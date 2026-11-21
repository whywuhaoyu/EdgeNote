[CmdletBinding()]
param(
    [ValidateSet('Probe', 'TrayClick', 'Hotkey')]
    [string]$Action = 'Probe',
    [uint32]$CandidatePid,
    [string]$CandidateExe,
    [string]$CandidateDataDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class EdgeNoteInputQa
{
    [StructLayout(LayoutKind.Sequential)]
    public struct Point
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        public ushort Key, ScanCode;
        public uint Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public MouseInput Mouse;
        [FieldOffset(0)] public KeyboardInput Keyboard;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        public uint Type;
        public InputData Data;
    }

    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] private static extern IntPtr GetThreadDesktop(uint tid);
    [DllImport("user32.dll")] private static extern IntPtr GetProcessWindowStation();
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder buffer, int size, out int needed);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("shell32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CommandLineToArgvW(string command, out int count);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string className, string windowName);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hwnd, StringBuilder buffer, int size);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint policy);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint size, [In] Input[] events, int structSize);

    private static string ObjectName(IntPtr handle)
    {
        int needed;
        var buffer = new StringBuilder(256);
        if (handle == IntPtr.Zero || !GetUserObjectInformation(handle, 2, buffer, buffer.Capacity * 2, out needed))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        return buffer.ToString();
    }

    public static string ThreadDesktop() { return ObjectName(GetThreadDesktop(GetCurrentThreadId())); }
    public static string WindowStation() { return ObjectName(GetProcessWindowStation()); }
    public static string InputDesktop()
    {
        IntPtr handle = OpenInputDesktop(0, false, 1);
        if (handle == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        try { return ObjectName(handle); }
        finally { CloseDesktop(handle); }
    }

    public static void AssertInputDesktop()
    {
        if (WindowStation() != "WinSta0" || ThreadDesktop() != "Default" || InputDesktop() != "Default")
            throw new InvalidOperationException("The input desktop must be WinSta0\\Default.");
    }

    public static string[] ParseArguments(string command)
    {
        int count;
        IntPtr pointer = CommandLineToArgvW(command, out count);
        if (pointer == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var arguments = new string[count];
            for (var index = 0; index < count; index++)
                arguments[index] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(pointer, index * IntPtr.Size));
            return arguments;
        }
        finally { LocalFree(pointer); }
    }

    public static uint WindowOwner(IntPtr hwnd)
    {
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        return pid;
    }

    private static void AssertReleasedKeys()
    {
        foreach (var key in new[] { 1, 2, 4, 16, 17, 18, 0x5b, 0x5c, 0x4e })
            if ((GetAsyncKeyState(key) & 0x8000) != 0)
                throw new InvalidOperationException("Release mouse buttons, modifiers and N before capture input.");
    }

    private static Input Key(ushort key, bool up)
    {
        return new Input { Type = 1, Data = new InputData { Keyboard = new KeyboardInput { Key = key, Flags = up ? 2u : 0u } } };
    }

    private static Input Mouse(uint flags)
    {
        return new Input { Type = 0, Data = new InputData { Mouse = new MouseInput { Flags = flags } } };
    }

    private static void SendChecked(Input[] events, Input[] recovery)
    {
        uint sent = SendInput((uint)events.Length, events, Marshal.SizeOf(typeof(Input)));
        if (sent == events.Length) return;
        int error = Marshal.GetLastWin32Error();
        if (sent != 0) SendInput((uint)recovery.Length, recovery, Marshal.SizeOf(typeof(Input)));
        throw new InvalidOperationException("SendInput accepted " + sent + " of " + events.Length + " events, error " + error + ".");
    }

    public static void CaptureHotkey()
    {
        AssertInputDesktop();
        AssertReleasedKeys();
        var release = new[] { Key(0x4e, true), Key(0xa4, true), Key(0xa2, true) };
        SendChecked(new[] { Key(0xa2, false), Key(0xa4, false), Key(0x4e, false), release[0], release[1], release[2] }, release);
    }

    private static bool CursorIsAt(Point point)
    {
        Point current;
        return GetCursorPos(out current) && current.X == point.X && current.Y == point.Y;
    }

    private static void AssertExplorerTrayAt(Point point)
    {
        IntPtr window = GetAncestor(WindowFromPoint(point), 2);
        var name = new StringBuilder(128);
        uint pid = WindowOwner(window);
        if (pid == 0 || GetClassName(window, name, name.Capacity) == 0 ||
            !String.Equals(Process.GetProcessById((int)pid).ProcessName, "explorer", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The verified click point is not owned by Explorer.");

        switch (name.ToString()) {
            case "Shell_TrayWnd":
            case "Shell_SecondaryTrayWnd":
            case "NotifyIconOverflowWindow":
            case "TopLevelWindowForOverflowXamlIsland":
                return;
            default:
                throw new InvalidOperationException("The verified click point is not on the Explorer notification area.");
        }
    }

    public static void ClickTrayPoint(int x, int y)
    {
        AssertInputDesktop();
        AssertReleasedKeys();
        Point previous;
        if (!GetCursorPos(out previous)) throw new Win32Exception(Marshal.GetLastWin32Error());
        var target = new Point { X = x, Y = y };
        AssertExplorerTrayAt(target);
        if (!SetCursorPos(x, y)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            AssertExplorerTrayAt(target);
            AssertReleasedKeys();
            if (!CursorIsAt(target)) throw new InvalidOperationException("The pointer moved before the tray click.");
            SendChecked(new[] { Mouse(0x0002), Mouse(0x0004) }, new[] { Mouse(0x0004) });
            System.Threading.Thread.Sleep(80);
        }
        finally {
            if (CursorIsAt(target) && ThreadDesktop() == "Default" && InputDesktop() == "Default")
                SetCursorPos(previous.X, previous.Y);
        }
    }
}
'@

function Assert-Candidate {
    if (!$CandidatePid -or !$CandidateExe -or !$CandidateDataDir) {
        throw '必须提供隔离候选的 PID、绝对程序路径和绝对资料目录。'
    }
    if (![IO.Path]::IsPathFullyQualified($CandidateExe) -or ![IO.Path]::IsPathFullyQualified($CandidateDataDir)) {
        throw '隔离候选程序和资料目录必须使用绝对路径。'
    }
    $root = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '../..')).FullName
    $exe = Get-Item -LiteralPath $CandidateExe
    $data = Get-Item -LiteralPath $CandidateDataDir
    $run = $exe.Directory
    if ($exe.PSIsContainer -or !$data.PSIsContainer -or $exe.Name -ne 'EdgeNote.exe' -or
        $data.Name -ne 'data' -or $data.Parent.FullName -ne $run.FullName -or
        $run.Name -notmatch '^paid-v3-real-entry-[a-z0-9_]+$' -or $run.Parent.FullName -ne (Join-Path $root 'work')) {
        throw '只允许项目 work/paid-v3-* 内的 EdgeNote.exe 和同目录 data。'
    }
    foreach ($entry in @($exe, $data, $run, $run.Parent)) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw '隔离候选路径不可经过重解析点。'
        }
    }
    $ownSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $candidate = @(Get-CimInstance Win32_Process -Filter "Name='EdgeNote.exe'" |
        Where-Object SessionId -eq $ownSession)
    if ($candidate.Count -ne 1 -or $candidate[0].ProcessId -ne $CandidatePid -or
        $candidate[0].ExecutablePath -ne $exe.FullName -or !$candidate[0].CommandLine) {
        throw '当前会话必须只运行已核对路径的隔离候选。'
    }
    $argv = [EdgeNoteInputQa]::ParseArguments($candidate[0].CommandLine)
    if ($argv.Count -ne 3 -or $argv[0] -ne $exe.FullName -or $argv[1] -ne '--data-dir' -or $argv[2] -ne $data.FullName) {
        throw '隔离候选命令行没有明确使用已核对的资料目录。'
    }
    $identifier = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'src-tauri/tauri.conf.json') |
        ConvertFrom-Json).identifier
    $receiver = [EdgeNoteInputQa]::FindWindow("$identifier-sic", "$identifier-siw")
    if ([EdgeNoteInputQa]::WindowOwner($receiver) -ne $CandidatePid) {
        throw '当前桌面的单实例接收窗口不属于隔离候选。'
    }
}

$trayClasses = @('Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland')
function Find-TrayButton([switch]$Chevron) {
    $roots = [Windows.Automation.AutomationElement]::RootElement.FindAll(
        [Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
    $button = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
    foreach ($root in $roots) {
        $rootClass = $root.Current.ClassName
        if ($rootClass -notin $trayClasses -or $root.Current.IsOffscreen) { continue }
        $owner = Get-Process -Id $root.Current.ProcessId -ErrorAction SilentlyContinue
        if ($null -eq $owner -or $owner.ProcessName -ne 'explorer') { continue }
        foreach ($element in $root.FindAll([Windows.Automation.TreeScope]::Descendants, $button)) {
            $info = $element.Current
            $rect = $info.BoundingRectangle
            if ($info.IsOffscreen -or !$info.IsEnabled -or $rect.IsEmpty -or $rect.Width -lt 4 -or $rect.Height -lt 4) { continue }
            if ($Chevron) {
                if ($rootClass -eq 'Shell_TrayWnd' -and $info.AutomationId -eq 'SystemTrayIcon' -and
                    $info.Name -match '^(显示隐藏的图标|显示隐藏图标|Show hidden icons)$') { $element }
            } elseif ($info.AutomationId -eq 'NotifyItemIcon' -and $info.Name -match '^悬笺(?: EdgeNote)?$') {
                $element
            }
        }
    }
}

function Click-TrayButton([Windows.Automation.AutomationElement]$Element) {
    Assert-Candidate
    $rect = $Element.Current.BoundingRectangle
    if ($Element.Current.IsOffscreen -or !$Element.Current.IsEnabled -or $rect.IsEmpty) { throw '已识别托盘控件不再可用。' }
    if (![double]::IsFinite($rect.X) -or ![double]::IsFinite($rect.Y) -or
        ![double]::IsFinite($rect.Width) -or ![double]::IsFinite($rect.Height)) {
        throw '托盘控件没有有效坐标。'
    }
    [EdgeNoteInputQa]::ClickTrayPoint([int]($rect.Left + $rect.Width / 2), [int]($rect.Top + $rect.Height / 2))
}

$previousDpi = [EdgeNoteInputQa]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($previousDpi -eq [IntPtr]::Zero) { throw '无法使用实际屏幕像素坐标。' }
try {
    if ($Action -eq 'Probe') {
        if ($CandidatePid -or $CandidateExe -or $CandidateDataDir) { Assert-Candidate }
        $inputDesktop = [EdgeNoteInputQa]::InputDesktop()
        $threadDesktop = [EdgeNoteInputQa]::ThreadDesktop()
        $windowStation = [EdgeNoteInputQa]::WindowStation()
        $interactive = $windowStation -eq 'WinSta0' -and $threadDesktop -eq 'Default' -and $inputDesktop -eq 'Default'
        @{
            action = $Action
            windowStation = $windowStation
            threadDesktop = $threadDesktop
            inputDesktop = $inputDesktop
            interactive = $interactive
            namedTrayButtons = if ($interactive) { @(Find-TrayButton).Count } else { $null }
            overflowChevrons = if ($interactive) { @(Find-TrayButton -Chevron).Count } else { $null }
        } | ConvertTo-Json -Compress
        return
    }

    [EdgeNoteInputQa]::AssertInputDesktop()
    Assert-Candidate
    if ($Action -eq 'Hotkey') {
        [EdgeNoteInputQa]::CaptureHotkey()
        @{ action = $Action; pid = $CandidatePid; inputDesktop = 'Default'; source = 'SendInput' } | ConvertTo-Json -Compress
        return
    }

    $matches = @(Find-TrayButton)
    $openedOverflow = $false
    if ($matches.Count -eq 0) {
        $chevrons = @(Find-TrayButton -Chevron)
        if ($chevrons.Count -ne 1) { throw '找不到唯一的通知区折叠按钮。' }
        Click-TrayButton $chevrons[0]
        $openedOverflow = $true
        for ($attempt = 0; $attempt -lt 20 -and $matches.Count -eq 0; $attempt++) {
            Start-Sleep -Milliseconds 100
            $matches = @(Find-TrayButton)
        }
    }
    if ($matches.Count -ne 1) { throw '找不到唯一的悬笺通知图标，已停止点击。' }
    Click-TrayButton $matches[0]
    @{
        action = $Action
        pid = $CandidatePid
        inputDesktop = 'Default'
        openedOverflow = $openedOverflow
        source = 'Explorer UI Automation + SendInput'
    } | ConvertTo-Json -Compress
}
finally {
    [void][EdgeNoteInputQa]::SetThreadDpiAwarenessContext($previousDpi)
}
