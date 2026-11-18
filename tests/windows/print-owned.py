"""捕获指定测试进程的窗口，不读取用户桌面。"""
import ctypes as c
from ctypes import wintypes as w
import sys
from PIL import Image

u = c.windll.user32
g = c.windll.gdi32
u.SetProcessDpiAwarenessContext(c.c_void_p(-4))
hwnd = w.HWND(int(sys.argv[1]))
pid = w.DWORD()
u.GetWindowThreadProcessId(hwnd, c.byref(pid))
assert pid.value == int(sys.argv[2])
r = w.RECT()
assert u.GetWindowRect(hwnd, c.byref(r))
width, height = r.right-r.left, r.bottom-r.top
assert 1 <= width <= 16000 and 1 <= height <= 16000
u.GetWindowDC.restype = w.HDC
g.CreateCompatibleDC.restype = w.HDC
g.CreateCompatibleBitmap.restype = w.HBITMAP
g.SelectObject.restype = w.HANDLE
dc = w.HDC(u.GetWindowDC(hwnd))
mem = w.HDC(g.CreateCompatibleDC(dc))
bitmap = w.HBITMAP(g.CreateCompatibleBitmap(dc,width,height))
old = w.HANDLE(g.SelectObject(mem,bitmap))
try:
    assert u.PrintWindow(hwnd,mem,2)
    g.SelectObject(mem,old)
    header = c.create_string_buffer(40)
    import struct
    struct.pack_into('<IiiHHIIiiII', header, 0, 40, width, -height, 1, 32, 0, width*height*4,0,0,0,0)
    pixels = c.create_string_buffer(width*height*4)
    assert g.GetDIBits(mem,bitmap,0,height,pixels,header,0) == height
    Image.frombytes('RGB',(width,height),pixels.raw,'raw','BGRX').save(sys.argv[3])
finally:
    g.SelectObject(mem,old)
    g.DeleteObject(bitmap)
    g.DeleteDC(mem)
    u.ReleaseDC(hwnd,dc)
