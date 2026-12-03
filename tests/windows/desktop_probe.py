"""本项目原生窗口验收辅助。仅操作显式指定的测试窗口/坐标。"""
import ctypes
import ctypes.wintypes as w
import json
import os
import sys
import time

sys.stdout.reconfigure(encoding='utf-8')

u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
u.GetForegroundWindow.restype = w.HWND
u.WindowFromPoint.restype = w.HWND
u.GetWindowRect.argtypes = [w.HWND, ctypes.POINTER(w.RECT)]
u.ClientToScreen.argtypes = [w.HWND, ctypes.POINTER(w.POINT)]
u.GetWindowThreadProcessId.argtypes = [w.HWND, ctypes.POINTER(w.DWORD)]
u.GetWindowRgn.argtypes = [w.HWND, w.HANDLE]
u.SetForegroundWindow.argtypes = [w.HWND]
u.SetWindowPos.argtypes = [w.HWND, w.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, w.UINT]
u.GetParent.argtypes = [w.HWND]
u.GetParent.restype = w.HWND
u.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
u.GetTopWindow.argtypes = [w.HWND]
u.GetTopWindow.restype = w.HWND
u.GetWindow.argtypes = [w.HWND, w.UINT]
u.GetWindow.restype = w.HWND

def windows(pid):
    found = []
    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def enum(hwnd, _):
        process_id = w.DWORD()
        u.GetWindowThreadProcessId(hwnd, ctypes.byref(process_id))
        if process_id.value == pid and u.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(512)
            u.GetWindowTextW(hwnd, buf, 512)
            rect = w.RECT()
            u.GetWindowRect(hwnd, ctypes.byref(rect))
            found.append({"hwnd": hwnd, "title": buf.value,
                          "left": rect.left, "top": rect.top,
                          "width": rect.right-rect.left, "height": rect.bottom-rect.top,
                          "dpi": u.GetDpiForWindow(hwnd)})
        return True
    u.EnumWindows(enum, 0)
    return found

cmd = sys.argv[1]
if cmd == 'query':
    print(json.dumps({"windows": windows(int(sys.argv[2])), "foreground": u.GetForegroundWindow()}, ensure_ascii=False))
elif cmd == 'ball-title-tip':
    result = []
    for frame in windows(int(sys.argv[2])):
        handle = w.HWND(frame['hwnd'])
        name = ctypes.create_unicode_buffer(128)
        u.GetClassNameW(handle, name, len(name))
        if name.value != 'tooltips_class32':
            continue
        text = ctypes.create_unicode_buffer(21000)
        received = ctypes.c_size_t()
        u.SendMessageTimeoutW(handle, 13, len(text), ctypes.byref(text), 2, 500, ctypes.byref(received))
        result.append(dict(frame, title=text.value))
    print(json.dumps(result, ensure_ascii=False))
elif cmd == 'drag-reminder':
    owner, pid = map(int, sys.argv[2:4])
    assert os.environ.get('EDGENOTE_QA_DESKTOP', '').startswith('EdgeNoteQA')
    assert any(frame['hwnd'] == owner and frame['title'] == '悬笺 EdgeNote' for frame in windows(pid))
    children = []
    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def find_render(child, _):
        name = ctypes.create_unicode_buffer(128)
        u.GetClassNameW(child, name, 128)
        if name.value == 'Chrome_RenderWidgetHostHWND' and u.IsWindowVisible(child):
            children.append(child)
        return True
    u.EnumChildWindows(owner, find_render, 0)
    assert len(children) == 1, children
    target = children[0]
    u.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
    u.ScreenToClient.argtypes = [w.HWND, ctypes.POINTER(w.POINT)]
    rect = w.RECT()
    assert u.GetWindowRect(owner, ctypes.byref(rect))
    center = ((rect.left + rect.right) // 2, (rect.top + rect.bottom) // 2)
    def post(message, buttons, dx, dy):
        point = w.POINT(center[0] + dx, center[1] + dy)
        assert u.ScreenToClient(target, ctypes.byref(point))
        assert u.PostMessageW(target, message, buttons, (point.y & 65535) << 16 | (point.x & 65535))
    frames = []
    post(0x200, 0, 0, 0)
    time.sleep(.55)
    post(0x201, 1, 0, 0)
    try:
        for step in range(1, 21):
            post(0x200, 1, -6 * step, -3 * step)
            time.sleep(.02)
            assert u.GetWindowRect(owner, ctypes.byref(rect))
            frames.append([rect.left, rect.top])
    finally:
        post(0x202, 0, -120, -60)
    print(json.dumps(frames))
elif cmd == 'window-state':
    hwnd = w.HWND(int(sys.argv[2]))
    rect = w.RECT()
    title = ctypes.create_unicode_buffer(256)
    u.GetWindowTextW(hwnd,title,256)
    u.GetWindowRect(hwnd,ctypes.byref(rect))
    print(json.dumps(dict(hwnd=hwnd.value,title=title.value,visible=bool(u.IsWindowVisible(hwnd)),minimized=bool(u.IsIconic(hwnd)),
                          topmost=bool(u.GetWindowLongW(hwnd,-20) & 8),left=rect.left,top=rect.top,
                          width=rect.right-rect.left,height=rect.bottom-rect.top,style=u.GetWindowLongW(hwnd,-16)),ensure_ascii=False))
elif cmd == 'backdrop':
    hwnd = w.HWND(int(sys.argv[2]))
    value = ctypes.c_int()
    dwm = ctypes.windll.dwmapi.DwmGetWindowAttribute
    dwm.argtypes = [w.HWND, w.DWORD, ctypes.POINTER(ctypes.c_int), w.DWORD]
    result = dwm(hwnd, 38, ctypes.byref(value), ctypes.sizeof(value))
    print(json.dumps({'systemBackdrop': value.value if result >= 0 else None}))
elif cmd == 'resize':
    hwnd, width, height = (int(value) for value in sys.argv[2:])
    if not u.IsWindowVisible(w.HWND(hwnd)):
        raise RuntimeError('只能调整可见的测试窗口')
    if not u.SetWindowPos(w.HWND(hwnd), None, 0, 0, width, height, 0x0002 | 0x0004 | 0x0010):
        raise ctypes.WinError()
elif cmd == 'move-to-monitor':
    hwnd, pid = (int(value) for value in sys.argv[2:4])
    device = sys.argv[4]
    owner = w.DWORD()
    u.GetWindowThreadProcessId(w.HWND(hwnd), ctypes.byref(owner))
    if owner.value != pid or not u.IsWindowVisible(w.HWND(hwnd)):
        raise RuntimeError('只能移动本次验收进程的可见窗口')

    class MonitorInfoEx(ctypes.Structure):
        _fields_ = [('size', w.DWORD), ('monitor', w.RECT), ('work', w.RECT),
                    ('flags', w.DWORD), ('device', w.WCHAR * 32)]

    positions = {}
    monitor_callback = ctypes.WINFUNCTYPE(w.BOOL, w.HANDLE, w.HDC, ctypes.POINTER(w.RECT), w.LPARAM)
    u.GetMonitorInfoW.argtypes = [w.HANDLE, ctypes.POINTER(MonitorInfoEx)]
    u.EnumDisplayMonitors.argtypes = [w.HDC, ctypes.POINTER(w.RECT), monitor_callback, w.LPARAM]

    @monitor_callback
    def collect(monitor, _dc, _bounds, _data):
        info = MonitorInfoEx(size=ctypes.sizeof(MonitorInfoEx))
        if u.GetMonitorInfoW(monitor, ctypes.byref(info)):
            positions[info.device] = (info.work.left + 24, info.work.top + 24)
        return True

    if not u.EnumDisplayMonitors(None, None, collect, 0) or device not in positions:
        raise RuntimeError('没有找到指定的测试显示器')
    x, y = positions[device]
    if not u.SetWindowPos(w.HWND(hwnd), None, x, y, 0, 0, 0x0001 | 0x0004 | 0x0010):
        raise ctypes.WinError()
elif cmd == 'z-order':
    targets = {int(value) for value in sys.argv[2:]}
    hwnd = u.GetTopWindow(None)
    found = []
    seen = set()
    while hwnd and hwnd not in seen:
        seen.add(hwnd)
        if hwnd in targets:
            found.append(hwnd)
        hwnd = u.GetWindow(hwnd, 2)
    print(json.dumps(found))
elif cmd == 'monitor-work':
    class MonitorInfo(ctypes.Structure):
        _fields_ = [('size', w.DWORD), ('monitor', w.RECT), ('work', w.RECT), ('flags', w.DWORD)]
    u.MonitorFromWindow.argtypes = [w.HWND, w.DWORD]
    u.MonitorFromWindow.restype = w.HANDLE
    u.GetMonitorInfoW.argtypes = [w.HANDLE, ctypes.POINTER(MonitorInfo)]
    monitor = u.MonitorFromWindow(w.HWND(int(sys.argv[2])), 2)
    info = MonitorInfo()
    info.size = ctypes.sizeof(info)
    if not u.GetMonitorInfoW(monitor, ctypes.byref(info)):
        raise ctypes.WinError()
    print(json.dumps({key: getattr(info.work, key) for key in ('left', 'top', 'right', 'bottom')}))
elif cmd == 'info':
    hwnd = w.HWND(int(sys.argv[2]))
    parent = u.GetParent(hwnd)
    cls = ctypes.create_unicode_buffer(256)
    if parent:
        u.GetClassNameW(parent, cls, 256)
    alpha = ctypes.c_ubyte()
    color, flags = w.DWORD(), w.DWORD()
    okay = u.GetLayeredWindowAttributes(hwnd, ctypes.byref(color), ctypes.byref(alpha), ctypes.byref(flags))
    outer = w.RECT()
    client = w.POINT()
    u.GetWindowRect(hwnd, ctypes.byref(outer))
    u.ClientToScreen(hwnd, ctypes.byref(client))
    print(json.dumps({'parent': parent, 'parentClass': cls.value, 'visible': bool(u.IsWindowVisible(hwnd)), 'alpha': alpha.value if okay else None, 'style': u.GetWindowLongW(hwnd, -16), 'exStyle': u.GetWindowLongW(hwnd, -20), 'clientTopInset': client.y - outer.top}))
elif cmd == 'region':
    hwnd = w.HWND(int(sys.argv[2]))
    gdi = ctypes.windll.gdi32
    gdi.CreateRectRgn.restype = w.HANDLE
    gdi.PtInRegion.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_int]
    gdi.DeleteObject.argtypes = [w.HANDLE]
    rect = w.RECT()
    u.GetWindowRect(hwnd, ctypes.byref(rect))
    width, height = rect.right - rect.left, rect.bottom - rect.top
    shape = gdi.CreateRectRgn(0, 0, 1, 1)
    try:
        shape_type = u.GetWindowRgn(hwnd, shape)
        corners = [bool(gdi.PtInRegion(shape, x, y)) for x, y in ((0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1))]
        edges = [bool(gdi.PtInRegion(shape, x, y)) for x, y in (
            (width // 2, 0), (0, height // 2), (width - 1, height // 2), (width // 2, height - 1))]
        backdrop = ctypes.c_int()
        # DWMWA_SYSTEMBACKDROP_TYPE，较早的 Windows 不支持此查询。
        result = ctypes.windll.dwmapi.DwmGetWindowAttribute(hwnd, 38, ctypes.byref(backdrop), ctypes.sizeof(backdrop))
        print(json.dumps({'shapeType': shape_type, 'corners': corners, 'edges': edges,
                          'center': bool(gdi.PtInRegion(shape, width // 2, height // 2)),
                          'backdrop': backdrop.value if result >= 0 else None}))
    finally:
        gdi.DeleteObject(shape)
