"""Measure WM_NULL latency on the two top-level windows of one isolated QA process."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import re
import sys
import time

u = c.WinDLL("user32", use_last_error=True)
u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
u.SendMessageTimeoutW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM, w.UINT, w.UINT, c.POINTER(c.c_size_t)]
u.SendMessageTimeoutW.restype = c.c_ssize_t
u.IsHungAppWindow.argtypes = [w.HWND]
u.GetThreadDesktop.argtypes = [w.DWORD]
u.GetThreadDesktop.restype = w.HANDLE
u.GetUserObjectInformationW.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.POINTER(w.DWORD)]

pid, *windows = map(int, sys.argv[1:])
folder = Path(os.environ["EDGENOTE_QA_DIR"])
desktop = os.environ["EDGENOTE_QA_DESKTOP"]
assert re.fullmatch(r"EdgeNoteQA\d+", desktop)
assert len(windows) == 2 and windows[0] != windows[1]
for hwnd in windows:
    owner = w.DWORD()
    tid = u.GetWindowThreadProcessId(hwnd, c.byref(owner))
    name = c.create_unicode_buffer(256)
    required = w.DWORD()
    assert tid and owner.value == pid
    assert u.GetUserObjectInformationW(u.GetThreadDesktop(tid), 2, name, c.sizeof(name), c.byref(required))
    assert name.value == desktop


def sample(hwnd):
    owner = w.DWORD()
    tid = u.GetWindowThreadProcessId(hwnd, c.byref(owner))
    if not tid or owner.value != pid:
        raise RuntimeError("采样窗口已不属于当前验收进程")
    start = time.perf_counter()
    result = c.c_size_t()
    c.set_last_error(0)
    # SMTO_BLOCK | SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT. A zero reply value is normal for WM_NULL.
    arrived = bool(u.SendMessageTimeoutW(hwnd, 0, 0, 0, 0x23, 350, c.byref(result)))
    return {"ok": arrived, "ms": round((time.perf_counter() - start) * 1000, 1),
            "error": 0 if arrived else c.get_last_error(), "hung": bool(u.IsHungAppWindow(hwnd)), "tid": tid}


def wait_chain(tid):
    # WCT can identify a thread/message wait. A lock name can contain user data, so omit all names.
    class Lock(c.Structure):
        _fields_ = [("name", w.WCHAR * 128), ("timeout", c.c_int64), ("alertable", w.BOOL)]

    class Thread(c.Structure):
        _fields_ = [(key, w.DWORD) for key in ("pid", "tid", "waitMs", "switches")]

    class Detail(c.Union):
        _fields_ = [("lock", Lock), ("thread", Thread)]

    class Node(c.Structure):
        _fields_ = [("kind", c.c_int), ("status", c.c_int), ("detail", Detail)]

    api = c.WinDLL("advapi32", use_last_error=True)
    api.OpenThreadWaitChainSession.argtypes = [w.DWORD, c.c_void_p]
    api.OpenThreadWaitChainSession.restype = w.HANDLE
    api.CloseThreadWaitChainSession.argtypes = [w.HANDLE]
    api.GetThreadWaitChain.argtypes = [w.HANDLE, c.c_size_t, w.DWORD, w.DWORD,
                                       c.POINTER(w.DWORD), c.POINTER(Node), c.POINTER(w.BOOL)]
    session = api.OpenThreadWaitChainSession(0, None)
    if not session:
        return {"error": c.get_last_error()}
    try:
        count, nodes, cycle = w.DWORD(16), (Node * 16)(), w.BOOL()
        if not api.GetThreadWaitChain(session, 0, 0, tid, c.byref(count), nodes, c.byref(cycle)):
            return {"error": c.get_last_error()}
        return {"cycle": bool(cycle.value), "nodes": [{"type": n.kind, "status": n.status,
                **({"tid": n.detail.thread.tid} if n.kind == 8 and n.detail.thread.pid == pid else {})} for n in nodes[:count.value]]}
    finally:
        api.CloseThreadWaitChainSession(session)


started = time.monotonic()
point = w.POINT()
c.set_last_error(0)
cursor_available = bool(u.GetPhysicalCursorPos(c.byref(point)))
cursor = {"available": cursor_available, "error": 0 if cursor_available else c.get_last_error()}
with (folder / "native-heartbeat.jsonl").open("w", encoding="utf-8") as stream:
    previous_timeout = False
    while not (folder / "end-heartbeat").exists() and time.monotonic() - started < 60:
        row = {"epochMs": round(time.time() * 1000), "main": sample(windows[0]), "workbench": sample(windows[1])}
        first = stream.tell() == 0
        timed_out = not row["main"]["ok"] or not row["workbench"]["ok"]
        if first:
            row["physicalCursor"] = cursor
        if first or (timed_out and not previous_timeout):
            row["waitChains"] = {str(tid): wait_chain(tid) for tid in {row["main"]["tid"], row["workbench"]["tid"]}}
        previous_timeout = timed_out
        stream.write(json.dumps(row) + "\n")
        stream.flush()
        time.sleep(.12)
