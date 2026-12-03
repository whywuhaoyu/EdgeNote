"""在隔离桌面填写测试进程的文件选择器，只发送窗口消息。"""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
import sys


sys.stderr.reconfigure(encoding='utf-8')
user = c.WinDLL('user32', use_last_error=True)
kernel = c.WinDLL('kernel32', use_last_error=True)
enum_callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
user.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
user.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
user.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
user.GetWindowThreadProcessId.restype = w.DWORD
user.GetThreadDesktop.argtypes = [w.DWORD]
user.GetThreadDesktop.restype = w.HANDLE
user.OpenInputDesktop.argtypes = [w.DWORD, w.BOOL, w.DWORD]
user.OpenInputDesktop.restype = w.HANDLE
user.CloseDesktop.argtypes = [w.HANDLE]
user.GetUserObjectInformationW.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.POINTER(w.DWORD)]
user.EnumWindows.argtypes = [enum_callback, w.LPARAM]
user.EnumChildWindows.argtypes = [w.HWND, enum_callback, w.LPARAM]
user.IsWindowVisible.argtypes = [w.HWND]
user.GetDlgItem.argtypes = [w.HWND, c.c_int]
user.GetDlgItem.restype = w.HWND
user.GetDlgCtrlID.argtypes = [w.HWND]
user.GetDlgCtrlID.restype = c.c_int
user.SendMessageTimeoutW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM,
                                    w.UINT, w.UINT, c.POINTER(c.c_size_t)]
user.SendMessageTimeoutW.restype = w.LPARAM
user.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
kernel.GetCurrentThreadId.restype = w.DWORD


def desktop_name(handle):
    name = c.create_unicode_buffer(256)
    if not handle or not user.GetUserObjectInformationW(handle, 2, name, c.sizeof(name), None):
        raise c.WinError(c.get_last_error())
    return name.value


def window_text(get, hwnd):
    text = c.create_unicode_buffer(256)
    get(hwnd, text, len(text))
    return text.value


def main():
    pid, title, choice = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    isolated = os.environ['EDGENOTE_QA_DESKTOP']
    run = Path(os.environ['EDGENOTE_QA_DIR']).resolve(strict=True)
    save = '--save' in sys.argv[4:]
    save_extensions = {'导出一键部署包': '.zip', '保存悬笺备份': '.json', '导出悬笺球方案': '.json', '导出球体动效': '.json'}
    target = None if choice == '--cancel' else Path(choice).resolve(strict=not save)
    if target:
        if not target.is_relative_to(run) or not target.parent.is_dir():
            raise RuntimeError('只能选择本次隔离验收目录内的文件。')
        if save and target.suffix.lower() != save_extensions.get(title):
            raise RuntimeError('保存目标必须匹配该测试对话框的文件格式。')
        if (target.exists() or not save) and not target.is_file():
            raise RuntimeError('目标必须是文件。')
    input_desktop = user.OpenInputDesktop(0, False, 1)
    try:
        if desktop_name(input_desktop) == isolated:
            raise RuntimeError('验收桌面不能是当前输入桌面。')
    finally:
        if input_desktop:
            user.CloseDesktop(input_desktop)
    if desktop_name(user.GetThreadDesktop(kernel.GetCurrentThreadId())) != isolated:
        raise RuntimeError('文件选择助手未在指定隔离桌面。')

    def owns_window(hwnd):
        owner = w.DWORD()
        thread = user.GetWindowThreadProcessId(hwnd, c.byref(owner))
        return owner.value == pid and desktop_name(user.GetThreadDesktop(thread)) == isolated

    dialogs = []

    @enum_callback
    def find_dialog(hwnd, _):
        if (user.IsWindowVisible(hwnd) and window_text(user.GetClassNameW, hwnd) == '#32770'
                and window_text(user.GetWindowTextW, hwnd) == title and owns_window(hwnd)):
            dialogs.append(hwnd)
        return True

    user.EnumWindows(find_dialog, 0)
    if not dialogs:
        return 2
    if len(dialogs) != 1:
        raise RuntimeError('出现多个同名测试对话框。')
    dialog = dialogs[0]
    if '--filter-substring' in sys.argv:
        expected = sys.argv[sys.argv.index('--filter-substring') + 1]
        labels = []

        @enum_callback
        def read_filter(hwnd, _):
            if user.IsWindowVisible(hwnd) and owns_window(hwnd):
                value = c.create_unicode_buffer(512)
                result = c.c_size_t()
                if user.SendMessageTimeoutW(hwnd, 0x000D, len(value), c.addressof(value),
                                            3, 1000, c.byref(result)):
                    labels.append(value.value)
            return True

        user.EnumChildWindows(dialog, read_filter, 0)
        if not any(expected in text for text in labels):
            raise RuntimeError('当前文件类型没有显示要求的备份扩展名。')
    command = 2 if target is None else 1
    button = user.GetDlgItem(dialog, command)
    if not button or not owns_window(button):
        raise RuntimeError('无法确认测试对话框的操作按钮。')
    if target is not None:
        edit = user.GetDlgItem(dialog, 0x480)
        if not edit or not user.IsWindowVisible(edit):
            fields = []

            @enum_callback
            def find_edit(hwnd, _):
                if user.IsWindowVisible(hwnd) and window_text(user.GetClassNameW, hwnd) == 'Edit':
                    fields.append(hwnd)
                return True

            combo = user.GetDlgItem(dialog, 0x47C)
            if combo:
                user.EnumChildWindows(combo, find_edit, 0)
            if not fields and save:
                user.EnumChildWindows(dialog, find_edit, 0)
                matching = []
                for field in fields:
                    if user.GetDlgCtrlID(field) != 1001 or not owns_window(field):
                        continue
                    value = c.create_unicode_buffer(260)
                    read = c.c_size_t()
                    if user.SendMessageTimeoutW(field, 0x000D, len(value), c.addressof(value), 3, 1000, c.byref(read)):
                        package_name = title == '导出一键部署包' and value.value.startswith('悬笺-') and '-Windows-x64-部署包-' in value.value
                        backup_name = title == '保存悬笺备份' and value.value.startswith('悬笺备份-')
                        ball_design_name = title == '导出悬笺球方案' and value.value in ('悬笺球方案', '悬笺球方案.json')
                        ball_shell_name = title == '导出球体动效' and value.value in ('球体动效', '球体动效.json')
                        if package_name or backup_name or ball_design_name or ball_shell_name:
                            matching.append(field)
                fields = matching
                if not fields:
                    return 2
            if len(fields) != 1:
                raise RuntimeError('无法确认 Windows 文件名输入框。')
            edit = fields[0]
        if not owns_window(edit) or window_text(user.GetClassNameW, edit) != 'Edit':
            raise RuntimeError('文件名输入框不属于测试进程。')
        filename = c.create_unicode_buffer(str(target))
        result = c.c_size_t()
        if save:
            # 触发保存框组合控件的编辑通知，使其采用填写后的路径。
            messages = [(0x00B1, 0, -1), (0x00C2, 1, c.addressof(filename))]
            for message, first, second in messages:
                if not user.SendMessageTimeoutW(edit, message, first, second, 3, 2000, c.byref(result)):
                    raise c.WinError(c.get_last_error())
            value = c.create_unicode_buffer(32768)
            if not user.SendMessageTimeoutW(edit, 0x000D, len(value), c.addressof(value), 3, 2000, c.byref(result)):
                raise c.WinError(c.get_last_error())
            if value.value != str(target):
                raise RuntimeError('保存框中的路径和隔离验收路径不一致。')
        else:
            if not user.SendMessageTimeoutW(edit, 0x000C, 0, c.addressof(filename), 3, 2000, c.byref(result)) or not result.value:
                raise RuntimeError('无法填写测试文件路径。')
    if not user.PostMessageW(dialog, 0x0111, command, button):
        raise c.WinError(c.get_last_error())
    return 0


if __name__ == '__main__':
    sys.exit(main())
