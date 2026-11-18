"""在独立桌面运行验收。仅创建桌面，始终保留用户的输入桌面。"""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

class Startup(c.Structure):
    _fields_ = [('cb', w.DWORD), ('reserved', w.LPWSTR), ('desktop', w.LPWSTR),
                ('title', w.LPWSTR)] + [(n, w.DWORD) for n in
                'x y width height cols rows fill flags'.split()] + [
                ('show', w.WORD), ('reserved_size', w.WORD), ('reserved2', c.c_void_p),
                ('stdin', w.HANDLE), ('stdout', w.HANDLE), ('stderr', w.HANDLE)]

class Process(c.Structure):
    _fields_ = [('process', w.HANDLE), ('thread', w.HANDLE), ('pid', w.DWORD), ('tid', w.DWORD)]

user = c.WinDLL('user32', use_last_error=True)
kernel = c.WinDLL('kernel32', use_last_error=True)
user.CreateDesktopW.restype = w.HANDLE
user.OpenInputDesktop.restype = w.HANDLE
user.CloseDesktop.argtypes = [w.HANDLE]
kernel.CloseHandle.argtypes = [w.HANDLE]
kernel.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
kernel.GetExitCodeProcess.argtypes = [w.HANDLE, c.POINTER(w.DWORD)]

def input_desktop():
    handle = user.OpenInputDesktop(0, False, 1)
    name = c.create_unicode_buffer(256)
    if not handle or not user.GetUserObjectInformationW(w.HANDLE(handle), 2, name, c.sizeof(name), None):
        raise c.WinError(c.get_last_error())
    user.CloseDesktop(handle)
    return name.value

tests = Path(__file__).resolve().parent
work = tests.parents[1] / 'work'
work.mkdir(exist_ok=True)
run = Path(tempfile.mkdtemp(prefix='paid-v3-', dir=work))
name = 'EdgeNoteQA' + str(os.getpid())
before = input_desktop()
handle = user.CreateDesktopW(name, None, None, 0, 0x1ff, None)
if not handle:
    raise c.WinError(c.get_last_error())
os.environ['EDGENOTE_QA_DIR'] = str(run)
os.environ['EDGENOTE_QA_DESKTOP'] = name
node = shutil.which('node')
path = c.create_unicode_buffer(subprocess.list2cmdline([node, str(tests / 'verify-v3.cjs'), *sys.argv[1:]]))
startup = Startup(cb=c.sizeof(Startup), desktop='WinSta0\\' + name)
proc = Process()
try:
    if not kernel.CreateProcessW(node, path, None, None, False, 0x08000000, None,
                                 str(work.parent), c.byref(startup), c.byref(proc)):
        raise c.WinError(c.get_last_error())
    print(f'{run}  input={before} isolated={name}', flush=True)
    kernel.WaitForSingleObject(proc.process, 0xffffffff)
    code = w.DWORD()
    kernel.GetExitCodeProcess(proc.process, c.byref(code))
    after = input_desktop()
    (run / 'desktop.txt').write_text(f'inputBefore={before}\ninputAfter={after}\ntestDesktop={name}\n', encoding='utf8')
    if after != before:
        raise RuntimeError('输入桌面发生变化')
    print(f'input={after} exit={code.value}', flush=True)
    sys.exit(code.value)
finally:
    if proc.thread:
        kernel.CloseHandle(proc.thread)
    if proc.process:
        kernel.CloseHandle(proc.process)
    user.CloseDesktop(handle)
