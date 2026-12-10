# RouteHUD Dynamic Island v5.4 — 支持「仅当前窗口 / 全部窗口」双模式切换
# 特性：
#   1. 两种附着范围一键切换（岛底按钮 & 托盘右键）：
#      - 仅当前窗：只在当前活动窗口顶部显示灵动岛
#      - 全部窗口：屏幕上所有可见应用窗口顶部同时显示灵动胶囊（严格按各自窗口 Z-Order 叠放，并排全显、遮挡不穿透！点击任意副窗胶囊即切到该窗并展开大岛）
#   2. 苹果磨砂白 / 黑曜石暗夜双主题实时切换 + 精细 0.8px 发丝边框 + ClearType 锐利字体
#   3. 悬停淡入（默认）/ 常驻显示 / 顶边半隐藏 三种显示模式 + 窗口顶部左右拖动

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Net.Http

$logPath = Join-Path $env:TEMP "routehud-capsule.log"
function Write-Log([string]$msg) {
    try { Add-Content -Path $logPath -Value ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $msg) -Encoding UTF8 } catch {}
}
Set-Content -Path $logPath -Value ("=== RouteHUD Dynamic Island v5.4 Start {0} (PID={1}) ===" -f (Get-Date), $PID) -Encoding UTF8

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Global\RouteHUD_DynamicIsland_v5", [ref]$createdNew)
if (-not $createdNew) {
    Write-Log "Another island instance is running, exit."
    exit 0
}

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class RouteHudIslandWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("kernel32.dll")]
    public static extern IntPtr GetConsoleWindow();

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TOOLWINDOW = 0x00000080;
    public const int WS_EX_NOACTIVATE = 0x08000000;
    public const int SW_HIDE = 0;
    public const int SW_SHOWNA = 8;
    public const uint GW_HWNDPREV = 3;
    public const uint GW_OWNER = 4;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    public const int DWMWA_CLOAKED = 14;

    public static List<IntPtr> ListVisibleTopWindows(uint selfPid) {
        var list = new List<IntPtr>();
        var sb = new StringBuilder(128);
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
            if (GetWindow(hWnd, GW_OWNER) != IntPtr.Zero) return true;
            int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
            if ((ex & WS_EX_TOOLWINDOW) != 0) return true;
            if (GetWindowTextLength(hWnd) == 0) return true;

            int cloaked = 0;
            if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;

            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0 || pid == selfPid) return true;

            sb.Clear();
            GetClassName(hWnd, sb, 128);
            string cls = sb.ToString();
            if (cls == "Shell_TrayWnd" || cls == "Progman" || cls == "WorkerW" ||
                cls == "Windows.UI.Core.CoreWindow" || cls == "NotifyIconOverflowWindow" ||
                cls == "Shell_SecondaryTrayWnd") return true;

            RECT r;
            if (DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, 16) != 0) {
                GetWindowRect(hWnd, out r);
            }
            if ((r.Right - r.Left) < 340 || (r.Bottom - r.Top) < 180) return true;

            list.Add(hWnd);
            return list.Count < 14;
        }, IntPtr.Zero);
        return list;
    }

    public static IntPtr GetInsertAfterAbove(IntPtr targetHwnd, IntPtr skipHwnd) {
        IntPtr prev = GetWindow(targetHwnd, GW_HWNDPREV);
        int guard = 0;
        while (prev == skipHwnd && prev != IntPtr.Zero && guard++ < 8) {
            prev = GetWindow(prev, GW_HWNDPREV);
        }
        return prev; // IntPtr.Zero == HWND_TOP
    }
}
"@

try {
    $con = [RouteHudIslandWin32]::GetConsoleWindow()
    if ($con -ne [IntPtr]::Zero) { [void][RouteHudIslandWin32]::ShowWindow($con, [RouteHudIslandWin32]::SW_HIDE) }
} catch {}
try { [void][RouteHudIslandWin32]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        ShowActivated="False"
        UseLayoutRounding="True"
        SnapsToDevicePixels="True"
        TextOptions.TextFormattingMode="Display"
        TextOptions.TextRenderingMode="ClearType"
        RenderOptions.ClearTypeHint="Enabled"
        Width="400"
        Height="294"
        ResizeMode="NoResize"
        Title="RouteHUD Dynamic Island">
  <Window.Resources>
    <SolidColorBrush x:Key="ShadowBaseBg" Color="#E6FFFFFF"/>
    <SolidColorBrush x:Key="CardBg" Color="#CCE8EEF6"/>
    <SolidColorBrush x:Key="CardBorder" Color="#180F172A"/>
    <SolidColorBrush x:Key="PillBadgeBg" Color="#142563EB"/>
    <SolidColorBrush x:Key="PillBadgeBorder" Color="#282563EB"/>
    <SolidColorBrush x:Key="EnvBadgeBg" Color="#1416A34A"/>
    <SolidColorBrush x:Key="EnvBadgeBorder" Color="#3316A34A"/>
    <SolidColorBrush x:Key="BtnBg" Color="#F5FFFFFF"/>
    <SolidColorBrush x:Key="BtnBorder" Color="#1F0F172A"/>
    <SolidColorBrush x:Key="BtnHoverBg" Color="#FFFFFFFF"/>
    <SolidColorBrush x:Key="BtnHoverBorder" Color="#662563EB"/>
    <SolidColorBrush x:Key="BtnPressedBg" Color="#EBF1F8"/>
    <SolidColorBrush x:Key="GhostHoverBg" Color="#120F172A"/>
    <SolidColorBrush x:Key="DividerBrush" Color="#140F172A"/>
    <SolidColorBrush x:Key="TextPrimary" Color="#0F172A"/>
    <SolidColorBrush x:Key="TextSecondary" Color="#52607A"/>
    <SolidColorBrush x:Key="TextMuted" Color="#7C8AA3"/>
    <SolidColorBrush x:Key="ComboPopupBg" Color="#FAFFFFFF"/>
    <SolidColorBrush x:Key="ComboPopupBorder" Color="#240F172A"/>
    <SolidColorBrush x:Key="ComboItemHoverBg" Color="#E8F0FE"/>
    <SolidColorBrush x:Key="ComboItemHoverFg" Color="#1D4ED8"/>
    <SolidColorBrush x:Key="ComboItemSelBg" Color="#DBEAFE"/>
    <SolidColorBrush x:Key="ComboItemSelFg" Color="#1E40AF"/>

    <Style x:Key="IslandPillBtn" TargetType="Button">
      <Setter Property="Foreground" Value="{DynamicResource TextPrimary}"/>
      <Setter Property="Background" Value="{DynamicResource BtnBg}"/>
      <Setter Property="BorderBrush" Value="{DynamicResource BtnBorder}"/>
      <Setter Property="BorderThickness" Value="0.8"/>
      <Setter Property="FontFamily" Value="Microsoft YaHei UI, Segoe UI"/>
      <Setter Property="FontSize" Value="11.5"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Padding" Value="10,6.5"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Focusable" Value="False"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="bd" Background="{TemplateBinding Background}"
                    BorderBrush="{TemplateBinding BorderBrush}"
                    BorderThickness="{TemplateBinding BorderThickness}"
                    CornerRadius="8.5" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="bd" Property="Background" Value="{DynamicResource BtnHoverBg}"/>
                <Setter TargetName="bd" Property="BorderBrush" Value="{DynamicResource BtnHoverBorder}"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="bd" Property="Background" Value="{DynamicResource BtnPressedBg}"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="IslandGhostBtn" TargetType="Button">
      <Setter Property="Foreground" Value="{DynamicResource TextSecondary}"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="FontFamily" Value="Microsoft YaHei UI, Segoe UI"/>
      <Setter Property="FontSize" Value="10.5"/>
      <Setter Property="Padding" Value="6,3.5"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Focusable" Value="False"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="bd" Background="{TemplateBinding Background}" CornerRadius="6" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="bd" Property="Background" Value="{DynamicResource GhostHoverBg}"/>
                <Setter Property="Foreground" Value="{DynamicResource TextPrimary}"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="ThemeComboItem" TargetType="ComboBoxItem">
      <Setter Property="Foreground" Value="{DynamicResource TextPrimary}"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Padding" Value="10,6"/>
      <Setter Property="FontFamily" Value="Microsoft YaHei UI, Segoe UI"/>
      <Setter Property="FontSize" Value="11.5"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="ComboBoxItem">
            <Border x:Name="bd" Background="{TemplateBinding Background}" CornerRadius="6" Margin="3,1" Padding="{TemplateBinding Padding}">
              <ContentPresenter/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsHighlighted" Value="True">
                <Setter TargetName="bd" Property="Background" Value="{DynamicResource ComboItemHoverBg}"/>
                <Setter Property="Foreground" Value="{DynamicResource ComboItemHoverFg}"/>
              </Trigger>
              <Trigger Property="IsSelected" Value="True">
                <Setter TargetName="bd" Property="Background" Value="{DynamicResource ComboItemSelBg}"/>
                <Setter Property="Foreground" Value="{DynamicResource ComboItemSelFg}"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="ThemeComboBox" TargetType="ComboBox">
      <Setter Property="Foreground" Value="{DynamicResource TextPrimary}"/>
      <Setter Property="Background" Value="{DynamicResource BtnBg}"/>
      <Setter Property="BorderBrush" Value="{DynamicResource BtnBorder}"/>
      <Setter Property="FontFamily" Value="Microsoft YaHei UI, Segoe UI"/>
      <Setter Property="FontSize" Value="11.5"/>
      <Setter Property="ItemContainerStyle" Value="{StaticResource ThemeComboItem}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="ComboBox">
            <Grid>
              <ToggleButton x:Name="ToggleBtn" Focusable="False" Cursor="Hand"
                            IsChecked="{Binding IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}">
                <ToggleButton.Template>
                  <ControlTemplate TargetType="ToggleButton">
                    <Border x:Name="bd" Background="{DynamicResource BtnBg}" BorderBrush="{DynamicResource BtnBorder}" BorderThickness="0.8" CornerRadius="8" Padding="10,5,8,5">
                      <Grid>
                        <Grid.ColumnDefinitions>
                          <ColumnDefinition Width="*"/>
                          <ColumnDefinition Width="Auto"/>
                        </Grid.ColumnDefinitions>
                        <ContentPresenter Grid.Column="0"/>
                        <TextBlock Grid.Column="1" Text="▾" Foreground="{DynamicResource TextMuted}" FontSize="10" VerticalAlignment="Center" Margin="6,0,0,0"/>
                      </Grid>
                    </Border>
                    <ControlTemplate.Triggers>
                      <Trigger Property="IsMouseOver" Value="True">
                        <Setter TargetName="bd" Property="BorderBrush" Value="{DynamicResource BtnHoverBorder}"/>
                      </Trigger>
                    </ControlTemplate.Triggers>
                  </ControlTemplate>
                </ToggleButton.Template>
              </ToggleButton>
              <ContentPresenter IsHitTestVisible="False" Margin="10,5,24,5" VerticalAlignment="Center"
                                Content="{TemplateBinding SelectionBoxItem}"
                                ContentTemplate="{TemplateBinding SelectionBoxItemTemplate}"/>
              <Popup x:Name="PART_Popup" Placement="Bottom" IsOpen="{TemplateBinding IsDropDownOpen}" AllowsTransparency="True" Focusable="False">
                <Border Margin="0,4,0,0" MinWidth="{TemplateBinding ActualWidth}" MaxHeight="200"
                        Background="{DynamicResource ComboPopupBg}" BorderBrush="{DynamicResource ComboPopupBorder}" BorderThickness="0.8" CornerRadius="10" Padding="2,4">
                  <ScrollViewer VerticalScrollBarVisibility="Auto">
                    <ItemsPresenter/>
                  </ScrollViewer>
                </Border>
              </Popup>
            </Grid>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <Grid VerticalAlignment="Top" HorizontalAlignment="Center" Margin="0,4,0,0">
    <Border x:Name="ShadowLayer"
            Width="{Binding ActualWidth, ElementName=IslandShell}"
            Height="{Binding ActualHeight, ElementName=IslandShell}"
            CornerRadius="{Binding CornerRadius, ElementName=IslandShell}"
            Background="{DynamicResource ShadowBaseBg}"
            IsHitTestVisible="False">
      <Border.Effect>
        <DropShadowEffect x:Name="ShadowEffect" BlurRadius="18" ShadowDepth="4" Opacity="0.22" Color="#0F172A"/>
      </Border.Effect>
    </Border>

    <Border x:Name="IslandShell"
            Width="220"
            Height="29"
            CornerRadius="14.5"
            Background="#F6FFFFFF"
            BorderBrush="#280F172A"
            BorderThickness="0.8"
            ClipToBounds="True"
            Cursor="Hand"
            ToolTip="拖动可在当前窗口顶部左右移动 · 悬停展开">
      <Grid>
        <Grid x:Name="PeekView" Visibility="Collapsed" VerticalAlignment="Center" HorizontalAlignment="Center">
          <Border x:Name="PeekAccentBar" Width="46" Height="3" CornerRadius="1.5" Background="#3B82F6"/>
        </Grid>

        <Grid x:Name="CompactView" Margin="11,0,12,0" VerticalAlignment="Center">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <TextBlock Grid.Column="0" Text="⋮" Foreground="{DynamicResource TextMuted}" FontSize="10.5" Margin="0,0,5,0" VerticalAlignment="Center"/>
          <Ellipse x:Name="CompactDot" Grid.Column="1" Width="7.5" Height="7.5" Fill="#3B82F6" Margin="0,0,7,0" VerticalAlignment="Center"/>
          <StackPanel Grid.Column="2" Orientation="Horizontal" VerticalAlignment="Center">
            <TextBlock x:Name="CompactAppText" Text="RouteHUD" Foreground="{DynamicResource TextPrimary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11.5" FontWeight="SemiBold" MaxWidth="84" TextTrimming="CharacterEllipsis"/>
            <Border Width="0.8" Height="9.5" Background="{DynamicResource DividerBrush}" Margin="7,0,7,0" VerticalAlignment="Center"/>
            <TextBlock x:Name="CompactRouteText" Text="检测中" Foreground="#2563EB" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11.5" FontWeight="SemiBold" MaxWidth="112" TextTrimming="CharacterEllipsis"/>
          </StackPanel>
          <TextBlock x:Name="CompactRightHint" Grid.Column="3" Text="" Foreground="{DynamicResource TextMuted}" FontFamily="Consolas" FontSize="10" Margin="6,0,0,0" VerticalAlignment="Center"/>
        </Grid>

        <Grid x:Name="ExpandedView" Visibility="Collapsed" Opacity="0" Margin="16,13,16,10">
          <StackPanel>
            <Grid Margin="0,0,0,10">
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="Auto"/>
              </Grid.ColumnDefinitions>
              <StackPanel Grid.Column="0">
                <StackPanel Orientation="Horizontal">
                  <Ellipse x:Name="ExpDot" Width="7.5" Height="7.5" Fill="#3B82F6" Margin="0,0,7,0" VerticalAlignment="Center"/>
                  <TextBlock x:Name="ExpAppName" Text="RouteHUD" Foreground="{DynamicResource TextPrimary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="14" FontWeight="Bold" MaxWidth="195" TextTrimming="CharacterEllipsis"/>
                </StackPanel>
                <TextBlock x:Name="ExpProcMeta" Text="等待活动窗口…" Foreground="{DynamicResource TextMuted}" FontFamily="Consolas, Microsoft YaHei UI" FontSize="10.5" Margin="14.5,2,0,0" TextTrimming="CharacterEllipsis"/>
              </StackPanel>
              <Border Grid.Column="1" VerticalAlignment="Top" CornerRadius="99" Padding="8.5,2.5" Background="{DynamicResource PillBadgeBg}" BorderBrush="{DynamicResource PillBadgeBorder}" BorderThickness="0.8">
                <TextBlock x:Name="ExpStatusText" Text="代理" Foreground="#2563EB" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="10.5" FontWeight="SemiBold"/>
              </Border>
            </Grid>

            <Border CornerRadius="10" Background="{DynamicResource CardBg}" BorderBrush="{DynamicResource CardBorder}" BorderThickness="0.8" Padding="11,8" Margin="0,0,0,10">
              <StackPanel>
                <Grid>
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="Auto"/>
                  </Grid.ColumnDefinitions>
                  <TextBlock x:Name="ExpIpText" Grid.Column="0" Text="检测出口 IP 中…" Foreground="{DynamicResource TextPrimary}" FontFamily="Consolas, Microsoft YaHei UI" FontSize="13" FontWeight="Bold" VerticalAlignment="Center" Cursor="Hand" ToolTip="点击复制出口 IP"/>
                  <Border Grid.Column="1" CornerRadius="99" Padding="8,2" Background="{DynamicResource EnvBadgeBg}" BorderBrush="{DynamicResource EnvBadgeBorder}" BorderThickness="0.8">
                    <TextBlock x:Name="ExpEnvText" Text="IPPure" Foreground="#16A34A" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="10" FontWeight="SemiBold"/>
                  </Border>
                </Grid>
                <TextBlock x:Name="ExpGeoText" Text="等待数据…" Foreground="{DynamicResource TextSecondary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11" Margin="0,3.5,0,0" TextTrimming="CharacterEllipsis"/>
              </StackPanel>
            </Border>

            <Grid Margin="0,0,0,9">
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="8"/>
                <ColumnDefinition Width="*"/>
              </Grid.ColumnDefinitions>
              <Button x:Name="BtnDirect" Grid.Column="0" Style="{StaticResource IslandPillBtn}">
                <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                  <Ellipse Width="6.5" Height="6.5" Fill="#16A34A" Margin="0,0,6,0" VerticalAlignment="Center"/>
                  <TextBlock Text="固定直连" VerticalAlignment="Center"/>
                </StackPanel>
              </Button>
              <Button x:Name="BtnDefault" Grid.Column="2" Style="{StaticResource IslandPillBtn}">
                <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                  <Ellipse Width="6.5" Height="6.5" Fill="#3B82F6" Margin="0,0,6,0" VerticalAlignment="Center"/>
                  <TextBlock Text="跟随默认" VerticalAlignment="Center"/>
                </StackPanel>
              </Button>
            </Grid>

            <Grid Margin="0,0,0,10">
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="Auto"/>
                <ColumnDefinition Width="*"/>
              </Grid.ColumnDefinitions>
              <TextBlock Grid.Column="0" Text="固定节点" Foreground="{DynamicResource TextSecondary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11.5" VerticalAlignment="Center" Margin="0,0,9,0"/>
              <ComboBox x:Name="NodeCombo" Grid.Column="1" Style="{StaticResource ThemeComboBox}" Focusable="False"/>
            </Grid>

            <!-- 底部栏：显示模式 | 仅当前窗/全部窗口 | 磨砂白/暗夜黑 | 居中 | 面板 -->
            <Border BorderBrush="{DynamicResource DividerBrush}" BorderThickness="0,0.6,0,0" Padding="0,6,0,0">
              <Grid>
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width="*"/>
                  <ColumnDefinition Width="Auto"/>
                </Grid.ColumnDefinitions>
                <StackPanel Grid.Column="0" Orientation="Horizontal">
                  <Button x:Name="BtnModeToggle" Content="悬停淡入" Style="{StaticResource IslandGhostBtn}" ToolTip="循环切换：悬停淡入 / 常驻显示 / 顶边半隐藏"/>
                  <Button x:Name="BtnScopeToggle" Content="全部窗口" Style="{StaticResource IslandGhostBtn}" ToolTip="切换：全部可见窗口同时显示 / 仅当前选中窗口显示"/>
                  <Button x:Name="BtnThemeToggle" Content="磨砂白" Style="{StaticResource IslandGhostBtn}" ToolTip="切换：苹果磨砂白 / 黑曜石暗夜"/>
                </StackPanel>
                <StackPanel Grid.Column="1" Orientation="Horizontal">
                  <Button x:Name="BtnCenterPos" Content="居中" Style="{StaticResource IslandGhostBtn}" ToolTip="重置到窗口顶部居中"/>
                  <Button x:Name="BtnOpenPanel" Content="面板 ↗" Style="{StaticResource IslandGhostBtn}"/>
                </StackPanel>
              </Grid>
            </Border>
          </StackPanel>
        </Grid>
      </Grid>
    </Border>
  </Grid>
</Window>
"@

# 轻量副窗胶囊模板（用于「全部窗口」模式下的非焦点可见窗口，极低内存，点击即激活该窗并展开主灵动岛）
$miniXamlTemplate = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="False"
        ShowInTaskbar="False"
        ShowActivated="False"
        UseLayoutRounding="True"
        SnapsToDevicePixels="True"
        TextOptions.TextFormattingMode="Display"
        TextOptions.TextRenderingMode="ClearType"
        RenderOptions.ClearTypeHint="Enabled"
        Width="228"
        Height="36"
        ResizeMode="NoResize">
  <Grid VerticalAlignment="Top" HorizontalAlignment="Center" Margin="0,4,0,0">
    <Border x:Name="MiniShell"
            Width="212"
            Height="27"
            CornerRadius="13.5"
            Background="#F4FFFFFF"
            BorderBrush="#240F172A"
            BorderThickness="0.8"
            Cursor="Hand"
            ToolTip="点击切换到此窗口并控制分流">
      <Grid Margin="10,0,10,0" VerticalAlignment="Center">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto"/>
          <ColumnDefinition Width="*"/>
        </Grid.ColumnDefinitions>
        <Ellipse x:Name="MiniDot" Grid.Column="0" Width="7" Height="7" Fill="#3B82F6" Margin="0,0,7,0" VerticalAlignment="Center"/>
        <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center">
          <TextBlock x:Name="MiniApp" Text="App" Foreground="#0F172A" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11" FontWeight="SemiBold" MaxWidth="80" TextTrimming="CharacterEllipsis"/>
          <Border x:Name="MiniDiv" Width="0.8" Height="9" Background="#140F172A" Margin="6,0,6,0" VerticalAlignment="Center"/>
          <TextBlock x:Name="MiniRoute" Text="代理" Foreground="#2563EB" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11" FontWeight="SemiBold" MaxWidth="98" TextTrimming="CharacterEllipsis"/>
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$xaml)
$win = [Windows.Markup.XamlReader]::Load($reader)

$shadowEffect     = $win.FindName("ShadowEffect")
$islandShell      = $win.FindName("IslandShell")
$peekView         = $win.FindName("PeekView")
$peekAccentBar    = $win.FindName("PeekAccentBar")
$compactView      = $win.FindName("CompactView")
$compactDot       = $win.FindName("CompactDot")
$compactAppText   = $win.FindName("CompactAppText")
$compactRouteText = $win.FindName("CompactRouteText")
$compactRightHint = $win.FindName("CompactRightHint")
$expandedView     = $win.FindName("ExpandedView")
$expDot           = $win.FindName("ExpDot")
$expAppName       = $win.FindName("ExpAppName")
$expProcMeta      = $win.FindName("ExpProcMeta")
$expStatusText    = $win.FindName("ExpStatusText")
$expIpText        = $win.FindName("ExpIpText")
$expEnvText       = $win.FindName("ExpEnvText")
$expGeoText       = $win.FindName("ExpGeoText")
$btnDirect        = $win.FindName("BtnDirect")
$btnDefault       = $win.FindName("BtnDefault")
$nodeCombo        = $win.FindName("NodeCombo")
$btnModeToggle    = $win.FindName("BtnModeToggle")
$btnScopeToggle   = $win.FindName("BtnScopeToggle")
$btnThemeToggle   = $win.FindName("BtnThemeToggle")
$btnCenterPos     = $win.FindName("BtnCenterPos")
$btnOpenPanel     = $win.FindName("BtnOpenPanel")

$apiBase = "http://127.0.0.1:17080"

$httpHandler = New-Object System.Net.Http.HttpClientHandler
$httpHandler.UseProxy = $false
$script:httpClient = New-Object System.Net.Http.HttpClient($httpHandler)
$script:httpClient.Timeout = [TimeSpan]::FromSeconds(4)

$script:appsByProc = @{}
$script:ipInfo = $null
$script:nodesKey = ""
$script:currentProc = ""
$script:trackedHwnd = [IntPtr]::Zero
$script:trackedRect = New-Object RouteHudIslandWin32+RECT
$script:ownHwnd = [IntPtr]::Zero

$script:theme = "light"            # "light" (苹果磨砂白) | "dark" (黑曜石暗夜)
$script:displayMode = "fade"       # "fade" (悬停淡入) | "always" (常驻显示) | "peek" (顶边半隐藏)
$script:allWindowsMode = $true     # $true = 全部可见窗口都显示 | $false = 仅当前选中主窗口显示
$script:horizontalRatio = 0.50
$script:islandState = "compact"
$script:suppressCombo = $false
$script:leaveTicks = 0
$script:toastUntil = [DateTime]::MinValue
$script:isHiddenByWin = $false
$script:lastPosX = -99999
$script:lastPosY = -99999

# 副窗胶囊池：targetHwnd.ToInt64() -> @{ Win; Hwnd; Shell; Dot; App; Div; Route; LastX; LastY; LastVer; Hovered }
$script:miniPool = @{}
$script:miniTickCounter = 0
$script:pidNameCache = @{}
$script:appsVersion = 0

$script:isDragging = $false
$script:dragMoved = $false
$script:dragStartCursorX = 0
$script:dragStartWinLeftPx = 0

$script:appsTask = $null
$script:ipTask = $null
$script:statusTask = $null
$script:postTask = $null
$script:postProc = ""

$wa = [System.Windows.SystemParameters]::PrimaryScreenWidth
$win.Left = [Math]::Floor(($wa - $win.Width) / 2)
$win.Top  = 4

[System.Windows.Threading.Dispatcher]::CurrentDispatcher.add_UnhandledException({
    param($s, $e)
    Write-Log ("Unhandled UI Exception: " + $e.Exception.Message)
    $e.Handled = $true
})

$conv = New-Object Windows.Media.BrushConverter
function New-Brush([string]$hex) {
    $b = [System.Windows.Media.Brush]$conv.ConvertFromString($hex)
    if ($b.CanFreeze) { $b.Freeze() }
    return $b
}
function New-VGrad([string]$c1, [string]$c2) {
    $g = New-Object System.Windows.Media.LinearGradientBrush
    $g.StartPoint = New-Object System.Windows.Point(0, 0)
    $g.EndPoint   = New-Object System.Windows.Point(0, 1)
    $col1 = [System.Windows.Media.Color][System.Windows.Media.ColorConverter]::ConvertFromString($c1)
    $col2 = [System.Windows.Media.Color][System.Windows.Media.ColorConverter]::ConvertFromString($c2)
    [void]$g.GradientStops.Add((New-Object System.Windows.Media.GradientStop($col1, 0.0)))
    [void]$g.GradientStops.Add((New-Object System.Windows.Media.GradientStop($col2, 1.0)))
    if ($g.CanFreeze) { $g.Freeze() }
    return $g
}
function Set-Res([string]$key, $val) {
    $raw = if ($val -is [System.Management.Automation.PSObject]) { $val.BaseObject } else { $val }
    $win.Resources.Remove($key)
    $win.Resources.Add($key, $raw)
}

$bGreen = New-Brush "#16A34A"
$bBlue  = New-Brush "#3B82F6"
$bRed   = New-Brush "#EF4444"
$bAmber = New-Brush "#F59E0B"
$script:tGreen = New-Brush "#15803D"
$script:tBlue  = New-Brush "#2563EB"
$script:tRed   = New-Brush "#DC2626"
$script:tAmber = New-Brush "#B45309"

function Style-MiniEntry($entry) {
    if ($script:theme -eq "light") {
        $entry.Shell.Background  = New-VGrad "#F4FFFFFF" "#EAF1F5FB"
        $entry.Shell.BorderBrush = New-VGrad "#D6FFFFFF" "#240F172A"
        $entry.App.Foreground    = New-Brush "#0F172A"
        $entry.Div.Background    = New-Brush "#140F172A"
    } else {
        $entry.Shell.Background  = New-VGrad "#F40E131D" "#F407090F"
        $entry.Shell.BorderBrush = New-VGrad "#36FFFFFF" "#16FFFFFF"
        $entry.App.Foreground    = New-Brush "#F8FAFC"
        $entry.Div.Background    = New-Brush "#16FFFFFF"
    }
    $entry.Win.Opacity = if ($entry.Hovered) { 1.0 } elseif ($script:displayMode -eq "fade") { 0.42 } elseif ($script:displayMode -eq "peek") { 0.24 } else { 0.94 }
}

function Apply-Theme([string]$name) {
    $script:theme = $name
    if ($name -eq "light") {
        $islandShell.Background  = New-VGrad "#F6FFFFFF" "#ECF1F5FB"
        $islandShell.BorderBrush = New-VGrad "#D9FFFFFF" "#280F172A"
        Set-Res "ShadowBaseBg"     (New-Brush "#E6FFFFFF")
        Set-Res "CardBg"           (New-Brush "#CCE8EEF6")
        Set-Res "CardBorder"       (New-Brush "#180F172A")
        Set-Res "PillBadgeBg"      (New-Brush "#142563EB")
        Set-Res "PillBadgeBorder"  (New-Brush "#282563EB")
        Set-Res "EnvBadgeBg"       (New-Brush "#1416A34A")
        Set-Res "EnvBadgeBorder"   (New-Brush "#3316A34A")
        Set-Res "BtnBg"            (New-Brush "#F5FFFFFF")
        Set-Res "BtnBorder"        (New-Brush "#1F0F172A")
        Set-Res "BtnHoverBg"       (New-Brush "#FFFFFFFF")
        Set-Res "BtnHoverBorder"   (New-Brush "#662563EB")
        Set-Res "BtnPressedBg"     (New-Brush "#EBF1F8")
        Set-Res "GhostHoverBg"     (New-Brush "#120F172A")
        Set-Res "DividerBrush"     (New-Brush "#140F172A")
        Set-Res "TextPrimary"      (New-Brush "#0F172A")
        Set-Res "TextSecondary"    (New-Brush "#52607A")
        Set-Res "TextMuted"        (New-Brush "#7C8AA3")
        Set-Res "ComboPopupBg"     (New-Brush "#FAFFFFFF")
        Set-Res "ComboPopupBorder" (New-Brush "#240F172A")
        Set-Res "ComboItemHoverBg" (New-Brush "#E8F0FE")
        Set-Res "ComboItemHoverFg" (New-Brush "#1D4ED8")
        Set-Res "ComboItemSelBg"   (New-Brush "#DBEAFE")
        Set-Res "ComboItemSelFg"   (New-Brush "#1E40AF")
        $shadowEffect.Opacity    = 0.22
        $script:tGreen = New-Brush "#15803D"
        $script:tBlue  = New-Brush "#2563EB"
        $script:tRed   = New-Brush "#DC2626"
        $script:tAmber = New-Brush "#B45309"
        $btnThemeToggle.Content = "磨砂白"
        if ($script:miTheme) { $script:miTheme.Text = "主题：苹果磨砂白（切换暗夜）" }
    } else {
        $islandShell.Background  = New-VGrad "#F60E131D" "#F607090F"
        $islandShell.BorderBrush = New-VGrad "#38FFFFFF" "#16FFFFFF"
        Set-Res "ShadowBaseBg"     (New-Brush "#FF05070C")
        Set-Res "CardBg"           (New-Brush "#D6121826")
        Set-Res "CardBorder"       (New-Brush "#1AFFFFFF")
        Set-Res "PillBadgeBg"      (New-Brush "#1D3B82F6")
        Set-Res "PillBadgeBorder"  (New-Brush "#383B82F6")
        Set-Res "EnvBadgeBg"       (New-Brush "#1A22C55E")
        Set-Res "EnvBadgeBorder"   (New-Brush "#3822C55E")
        Set-Res "BtnBg"            (New-Brush "#151B28")
        Set-Res "BtnBorder"        (New-Brush "#20FFFFFF")
        Set-Res "BtnHoverBg"       (New-Brush "#1F283D")
        Set-Res "BtnHoverBorder"   (New-Brush "#664F8CFF")
        Set-Res "BtnPressedBg"     (New-Brush "#121826")
        Set-Res "GhostHoverBg"     (New-Brush "#18FFFFFF")
        Set-Res "DividerBrush"     (New-Brush "#16FFFFFF")
        Set-Res "TextPrimary"      (New-Brush "#F8FAFC")
        Set-Res "TextSecondary"    (New-Brush "#94A3B8")
        Set-Res "TextMuted"        (New-Brush "#64748B")
        Set-Res "ComboPopupBg"     (New-Brush "#FA0B0F18")
        Set-Res "ComboPopupBorder" (New-Brush "#26FFFFFF")
        Set-Res "ComboItemHoverBg" (New-Brush "#2563EB")
        Set-Res "ComboItemHoverFg" (New-Brush "#FFFFFF")
        Set-Res "ComboItemSelBg"   (New-Brush "#1B355B")
        Set-Res "ComboItemSelFg"   (New-Brush "#93C5FD")
        $shadowEffect.Opacity    = 0.52
        $script:tGreen = New-Brush "#86EFAC"
        $script:tBlue  = New-Brush "#93C5FD"
        $script:tRed   = New-Brush "#FCA5A5"
        $script:tAmber = New-Brush "#FCD34D"
        $btnThemeToggle.Content = "暗夜黑"
        if ($script:miTheme) { $script:miTheme.Text = "主题：黑曜石暗夜（切换磨砂白）" }
    }
    $script:appsVersion++
    foreach ($entry in $script:miniPool.Values) { Style-MiniEntry $entry }
    if ($script:trackedHwnd -ne [IntPtr]::Zero) { Update-ContentForHwnd $script:trackedHwnd }
}

function Clear-AllMiniPills {
    foreach ($entry in @($script:miniPool.Values)) {
        try { $entry.Win.Close() } catch {}
    }
    $script:miniPool = @{}
}

function Get-OrCreateMiniPill([IntPtr]$targetHwnd) {
    $key = $targetHwnd.ToInt64()
    if ($script:miniPool.ContainsKey($key)) { return $script:miniPool[$key] }

    $r = New-Object System.Xml.XmlNodeReader ([xml]$miniXamlTemplate)
    $mw = [Windows.Markup.XamlReader]::Load($r)
    $mw.Left = -32000
    $mw.Top  = -32000
    $entry = @{
        Win     = $mw
        Hwnd    = [IntPtr]::Zero
        Target  = $targetHwnd
        Shell   = $mw.FindName("MiniShell")
        Dot     = $mw.FindName("MiniDot")
        App     = $mw.FindName("MiniApp")
        Div     = $mw.FindName("MiniDiv")
        Route   = $mw.FindName("MiniRoute")
        LastX   = -99999
        LastY   = -99999
        LastVer = -1
        Hovered = $false
    }
    $capturedTarget = $targetHwnd
    $capturedEntry = $entry
    $entry.Shell.Add_MouseEnter({
        $capturedEntry.Hovered = $true
        $capturedEntry.Win.Opacity = 1.0
    }.GetNewClosure())
    $entry.Shell.Add_MouseLeave({
        $capturedEntry.Hovered = $false
        $capturedEntry.Win.Opacity = if ($script:displayMode -eq "fade") { 0.42 } elseif ($script:displayMode -eq "peek") { 0.24 } else { 0.94 }
    }.GetNewClosure())
    $entry.Shell.Add_MouseLeftButtonUp({
        [void][RouteHudIslandWin32]::SetForegroundWindow($capturedTarget)
        $script:lastPosX = -99999
    }.GetNewClosure())

    $mw.Show()
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($mw)
    $mh = $helper.Handle
    $entry.Hwnd = $mh
    $ex = [RouteHudIslandWin32]::GetWindowLong($mh, [RouteHudIslandWin32]::GWL_EXSTYLE)
    [void][RouteHudIslandWin32]::SetWindowLong($mh, [RouteHudIslandWin32]::GWL_EXSTYLE, $ex -bor [RouteHudIslandWin32]::WS_EX_TOOLWINDOW -bor [RouteHudIslandWin32]::WS_EX_NOACTIVATE)
    [void][RouteHudIslandWin32]::ShowWindow($mh, [RouteHudIslandWin32]::SW_SHOWNA)
    Style-MiniEntry $entry
    $script:miniPool[$key] = $entry
    return $entry
}

function Get-RouteDisplayForHwnd([IntPtr]$hwnd) {
    $pidOut = [uint32]0
    [void][RouteHudIslandWin32]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
    if ($pidOut -eq 0 -or $pidOut -eq $PID) { return $null }
    $procName = $script:pidNameCache[$pidOut]
    if (-not $procName) {
        try {
            $procName = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName + ".exe"
            if ($script:pidNameCache.Count -gt 200) { $script:pidNameCache.Clear() }
            $script:pidNameCache[$pidOut] = $procName
        } catch { return $null }
    }
    $lookupKey = $procName.ToLower()
    $info = $script:appsByProc[$lookupKey]
    if (-not $info -and $lookupKey -eq "antigravity.exe") {
        $info = $script:appsByProc["language_server.exe"]
        if ($info) { $procName = "language_server.exe" }
    }
    $displayName = if ($info -and $info.display_name) { $info.display_name } else { $procName -replace '\.exe$','' }
    $isDirect = $false
    $boundNode = $null
    if ($info -and $info.configured_route) {
        if ($info.configured_route.kind -eq "direct") { $isDirect = $true }
        elseif ($info.configured_route.kind -eq "node") { $boundNode = $info.configured_route.name }
    }
    if (-not $boundNode -and -not $isDirect -and $info -and $info.actual_outbounds -and $info.actual_outbounds.Count -eq 1 -and $info.actual_outbounds[0] -eq "DIRECT") {
        $isDirect = $true
    }
    return @{ Proc = $procName; Display = $displayName; Info = $info; IsDirect = $isDirect; BoundNode = $boundNode }
}

function Sync-AllWindowMiniPills([IntPtr]$activeFg) {
    if (-not $script:allWindowsMode) {
        if ($script:miniPool.Count -gt 0) { Clear-AllMiniPills }
        return
    }
    $visible = [RouteHudIslandWin32]::ListVisibleTopWindows([uint32]$PID)
    $keepKeys = @{}
    foreach ($h in $visible) {
        if ($h -eq $activeFg -or $h -eq $script:ownHwnd) { continue }
        $k = $h.ToInt64()
        $keepKeys[$k] = $true
        $entry = Get-OrCreateMiniPill $h

        if ($entry.LastVer -ne $script:appsVersion) {
            $entry.LastVer = $script:appsVersion
            $d = Get-RouteDisplayForHwnd $h
            if ($d) {
                $entry.App.Text = $d.Display
                if ($d.Info -and $d.Info.leak_warning) {
                    $entry.Dot.Fill = $bRed; $entry.Route.Text = "混合走向"; $entry.Route.Foreground = $script:tRed
                } elseif ($d.IsDirect) {
                    $entry.Dot.Fill = $bGreen; $entry.Route.Text = "DIRECT"; $entry.Route.Foreground = $script:tGreen
                } else {
                    $lbl = if ($d.BoundNode) { $d.BoundNode } elseif ($d.Info -and $d.Info.actual_outbounds -and $d.Info.actual_outbounds.Count -gt 0) { $d.Info.actual_outbounds[0] } elseif ($script:ipInfo -and $script:ipInfo.node) { $script:ipInfo.node } else { "默认代理" }
                    $entry.Dot.Fill = $bBlue; $entry.Route.Text = $lbl; $entry.Route.Foreground = $script:tBlue
                }
            }
        }

        $r = New-Object RouteHudIslandWin32+RECT
        $hr = [RouteHudIslandWin32]::DwmGetWindowAttribute($h, [RouteHudIslandWin32]::DWMWA_EXTENDED_FRAME_BOUNDS, [ref]$r, 16)
        if ($hr -ne 0) { [void][RouteHudIslandWin32]::GetWindowRect($h, [ref]$r) }
        $scr = [System.Windows.Forms.Screen]::FromPoint([System.Drawing.Point]::new(($r.Left + $r.Right) / 2, ($r.Top + $r.Bottom) / 2))

        $ownR = New-Object RouteHudIslandWin32+RECT
        [void][RouteHudIslandWin32]::GetWindowRect($entry.Hwnd, [ref]$ownR)
        $mwW = $ownR.Right - $ownR.Left
        if ($mwW -lt 100) { $mwW = 228 }
        $halfW = $mwW / 2.0

        $minC = $r.Left + 120
        $maxC = [Math]::Max($minC, $r.Right - 265)
        $targetC = $minC + ($maxC - $minC) * $script:horizontalRatio
        $tx = [int]($targetC - $halfW)
        $ty = [int][Math]::Max($scr.WorkingArea.Top, $r.Top)

        # 严格按目标窗口的 Z-Order 放置在其正上方，不会遮挡位于它前面的主窗口；已就位则跳过 Win32 调用
        $aboveTarget = [RouteHudIslandWin32]::GetWindow($h, [RouteHudIslandWin32]::GW_HWNDPREV)
        if ($tx -ne $entry.LastX -or $ty -ne $entry.LastY -or $aboveTarget -ne $entry.Hwnd) {
            $entry.LastX = $tx
            $entry.LastY = $ty
            $insertAfter = [RouteHudIslandWin32]::GetInsertAfterAbove($h, $entry.Hwnd)
            [void][RouteHudIslandWin32]::SetWindowPos($entry.Hwnd, $insertAfter, $tx, $ty, 0, 0, [RouteHudIslandWin32]::SWP_NOSIZE -bor [RouteHudIslandWin32]::SWP_NOACTIVATE)
        }
    }

    foreach ($k in @($script:miniPool.Keys)) {
        if (-not $keepKeys.ContainsKey($k)) {
            try { $script:miniPool[$k].Win.Close() } catch {}
            $script:miniPool.Remove($k)
        }
    }
}

$easeOut = New-Object System.Windows.Media.Animation.CubicEase
$easeOut.EasingMode = [System.Windows.Media.Animation.EasingMode]::EaseOut

function Animate-Island([double]$w, [double]$h, [double]$radius, [int]$ms = 195) {
    $dur = New-Object System.Windows.Duration ([TimeSpan]::FromMilliseconds($ms))
    $animW = New-Object System.Windows.Media.Animation.DoubleAnimation($w, $dur)
    $animW.EasingFunction = $easeOut
    $animH = New-Object System.Windows.Media.Animation.DoubleAnimation($h, $dur)
    $animH.EasingFunction = $easeOut
    $islandShell.BeginAnimation([System.Windows.FrameworkElement]::WidthProperty, $animW)
    $islandShell.BeginAnimation([System.Windows.FrameworkElement]::HeightProperty, $animH)
    $islandShell.CornerRadius = New-Object System.Windows.CornerRadius($radius)
}

function Update-OpacityAndModeText {
    $mLbl = switch ($script:displayMode) {
        "fade"   { "悬停淡入" }
        "always" { "常驻显示" }
        "peek"   { "顶边半隐藏" }
    }
    $sLbl = if ($script:allWindowsMode) { "全部窗口" } else { "仅当前窗" }
    $btnModeToggle.Content = $mLbl
    $btnScopeToggle.Content = $sLbl
    if ($script:miMode) { $script:miMode.Text = "显示模式：$mLbl（点此切换）" }
    if ($script:miScope) { $script:miScope.Text = "显示范围：$sLbl（点此切换）" }

    foreach ($entry in $script:miniPool.Values) {
        $entry.Win.Opacity = if ($entry.Hovered) { 1.0 } elseif ($script:displayMode -eq "fade") { 0.42 } elseif ($script:displayMode -eq "peek") { 0.24 } else { 0.94 }
    }

    if ($script:isHiddenByWin) { $win.Opacity = 0.0; return }
    $activeHover = ($script:islandState -eq "expanded") -or ($script:islandState -eq "toast") -or $islandShell.IsMouseOver -or $script:isDragging
    if ($script:displayMode -eq "fade") {
        $win.Opacity = if ($activeHover) { 1.0 } else { 0.42 }
    } else {
        $win.Opacity = 1.0
    }
}

function Set-IslandState([string]$state) {
    if ($script:islandState -eq $state) { Update-OpacityAndModeText; return }
    $script:islandState = $state

    if ($state -eq "expanded") {
        $peekView.Visibility = [System.Windows.Visibility]::Collapsed
        $compactView.Visibility = [System.Windows.Visibility]::Collapsed
        $expandedView.Visibility = [System.Windows.Visibility]::Visible
        Animate-Island 368 240 19 205
        $fadeIn = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, (New-Object System.Windows.Duration([TimeSpan]::FromMilliseconds(150))))
        $expandedView.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $fadeIn)
    } elseif ($state -eq "toast") {
        $expandedView.Visibility = [System.Windows.Visibility]::Collapsed
        $expandedView.Opacity = 0
        $peekView.Visibility = [System.Windows.Visibility]::Collapsed
        $compactView.Visibility = [System.Windows.Visibility]::Visible
        Animate-Island 286 31 15.5 185
    } elseif ($state -eq "peek") {
        $expandedView.Visibility = [System.Windows.Visibility]::Collapsed
        $expandedView.Opacity = 0
        $compactView.Visibility = [System.Windows.Visibility]::Collapsed
        $peekView.Visibility = [System.Windows.Visibility]::Visible
        Animate-Island 108 8 4 175
    } else {
        $expandedView.Visibility = [System.Windows.Visibility]::Collapsed
        $expandedView.Opacity = 0
        $peekView.Visibility = [System.Windows.Visibility]::Collapsed
        $compactView.Visibility = [System.Windows.Visibility]::Visible
        Animate-Island 220 29 14.5 185
    }
    Update-OpacityAndModeText
}

function Show-LiveToast([string]$title, [string]$detail, $dotBrush, $textBrush, [int]$seconds = 3) {
    $compactDot.Fill = $dotBrush
    $compactAppText.Text = $title
    $compactRouteText.Text = $detail
    $compactRouteText.Foreground = $textBrush
    $script:toastUntil = (Get-Date).AddSeconds($seconds)
    if ($script:islandState -ne "expanded") { Set-IslandState "toast" }
}

function Start-BackendPoll {
    if ($null -eq $script:appsTask -or $script:appsTask.IsCompleted) { $script:appsTask = $script:httpClient.GetStringAsync("$apiBase/api/apps") }
    if ($null -eq $script:ipTask -or $script:ipTask.IsCompleted) { $script:ipTask = $script:httpClient.GetStringAsync("$apiBase/api/ip-check") }
    if ($null -eq $script:statusTask -or $script:statusTask.IsCompleted) { $script:statusTask = $script:httpClient.GetStringAsync("$apiBase/api/status") }
}

function Harvest-AsyncTasks {
    $changed = $false
    if ($script:appsTask -and $script:appsTask.IsCompleted) {
        if ($script:appsTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
            try {
                $apps = $script:appsTask.Result | ConvertFrom-Json
                $map = @{}
                foreach ($a in $apps) { if ($a.process_name) { $map[$a.process_name.ToLower()] = $a } }
                $script:appsByProc = $map
                $changed = $true
            } catch {}
        }
        $script:appsTask = $null
    }
    if ($script:ipTask -and $script:ipTask.IsCompleted) {
        if ($script:ipTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
            try {
                $ip = $script:ipTask.Result | ConvertFrom-Json
                if ($ip -and $ip.ip) { $script:ipInfo = $ip; $changed = $true }
            } catch {}
        }
        $script:ipTask = $null
    }
    if ($script:statusTask -and $script:statusTask.IsCompleted) {
        if ($script:statusTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
            try {
                $st = $script:statusTask.Result | ConvertFrom-Json
                if ($st -and $st.nodes -and -not $nodeCombo.IsDropDownOpen) {
                    $newNodes = @($st.nodes)
                    $newKey = $newNodes -join "`n"
                    if ($newKey -ne $script:nodesKey) {
                        $script:nodesKey = $newKey
                        $script:suppressCombo = $true
                        $nodeCombo.Items.Clear()
                        [void]$nodeCombo.Items.Add("— 选择固定节点 —")
                        foreach ($n in $newNodes) { [void]$nodeCombo.Items.Add($n) }
                        $nodeCombo.SelectedIndex = 0
                        $script:suppressCombo = $false
                    }
                }
            } catch {}
        }
        $script:statusTask = $null
    }
    if ($script:postTask -and $script:postTask.IsCompleted) {
        if ($script:postTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
            try {
                $respMsg = $script:postTask.Result
                $bodyStr = $respMsg.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                $j = $bodyStr | ConvertFrom-Json
                if ($respMsg.IsSuccessStatusCode -and $j.applied -ne $false) {
                    Show-LiveToast $script:postProc "已生效" $bGreen $script:tGreen 2
                } elseif ($j.applied -eq $false) {
                    Show-LiveToast $script:postProc "已保存待应用" $bAmber $script:tAmber 3
                } else {
                    Show-LiveToast $script:postProc "提交失败" $bRed $script:tRed 3
                }
            } catch { Show-LiveToast $script:postProc "响应解析失败" $bRed $script:tRed 3 }
        } else { Show-LiveToast $script:postProc "请求失败" $bRed $script:tRed 3 }
        $script:postTask = $null
        Start-BackendPoll
    }
    if ($changed) {
        $script:appsVersion++
        if ($script:trackedHwnd -ne [IntPtr]::Zero -and (Get-Date) -gt $script:toastUntil) {
            Update-ContentForHwnd $script:trackedHwnd
        }
    }
}

function Apply-Route([string]$kind, [string]$nodeName = $null) {
    if (-not $script:currentProc -or $script:currentProc -eq "未知进程") {
        Show-LiveToast "RouteHUD" "无法识别目标进程" $bAmber $script:tAmber 2
        return
    }
    $targetObj = if ($kind -eq "node") { @{ kind = "node"; name = $nodeName } } else { @{ kind = $kind } }
    $payload = (@{ processName = $script:currentProc; target = $targetObj; closeExisting = $true } | ConvertTo-Json -Compress)
    try {
        $content = New-Object System.Net.Http.StringContent($payload, [System.Text.Encoding]::UTF8, "application/json")
        $script:postProc = $script:currentProc -replace '\.exe$',''
        $script:postTask = $script:httpClient.PostAsync("$apiBase/api/app-route", $content)
        $expStatusText.Text = "应用中…"
    } catch { Show-LiveToast $script:currentProc "发送失败" $bRed $script:tRed 2 }
}

function Cycle-DisplayMode {
    if ($script:displayMode -eq "fade") { $script:displayMode = "always" }
    elseif ($script:displayMode -eq "always") { $script:displayMode = "peek" }
    else { $script:displayMode = "fade" }
    if ($script:islandState -ne "expanded") {
        $nextState = if ($script:displayMode -eq "peek") { "peek" } else { "compact" }
        Set-IslandState $nextState
    } else { Update-OpacityAndModeText }
}

function Toggle-ScopeMode {
    $script:allWindowsMode = -not $script:allWindowsMode
    if (-not $script:allWindowsMode) { Clear-AllMiniPills }
    Update-OpacityAndModeText
    Write-Log ("Scope switched: allWindowsMode=" + $script:allWindowsMode)
}

function Toggle-Theme {
    try {
        $nextTheme = if ($script:theme -eq "light") { "dark" } else { "light" }
        Apply-Theme $nextTheme
        Write-Log ("Theme switched to " + $script:theme)
    } catch { Write-Log ("Toggle-Theme err: " + $_.Exception.Message) }
}

# 系统托盘
$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$trayIcon.Text = "RouteHUD 灵动岛"
$trayIcon.Icon = [System.Drawing.SystemIcons]::Application
$trayIcon.Visible = $true

$trayMenu = New-Object System.Windows.Forms.ContextMenuStrip
$script:miScope = $trayMenu.Items.Add("显示范围：全部窗口（点此切换）")
$script:miScope.Add_Click({ Toggle-ScopeMode })
$script:miTheme = $trayMenu.Items.Add("主题：苹果磨砂白（切换暗夜）")
$script:miTheme.Add_Click({ Toggle-Theme })
$script:miMode = $trayMenu.Items.Add("显示模式：悬停淡入（点此切换）")
$script:miMode.Add_Click({ Cycle-DisplayMode })
$miCenter = $trayMenu.Items.Add("重置到窗口顶部居中")
$miCenter.Add_Click({ $script:horizontalRatio = 0.50; $script:lastPosX = -99999 })
$miPanel = $trayMenu.Items.Add("打开 RouteHUD 总览面板")
$miPanel.Add_Click({ Start-Process "$apiBase/" })
[void]$trayMenu.Items.Add("-")
$miExit = $trayMenu.Items.Add("退出 RouteHUD 灵动岛")
$miExit.Add_Click({ $trayIcon.Visible = $false; $trayIcon.Dispose(); $win.Close() })
$trayIcon.ContextMenuStrip = $trayMenu
$trayIcon.Add_DoubleClick({ Start-Process "$apiBase/" })

$win.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($win)
    $script:ownHwnd = $helper.Handle
    $ex = [RouteHudIslandWin32]::GetWindowLong($script:ownHwnd, [RouteHudIslandWin32]::GWL_EXSTYLE)
    [void][RouteHudIslandWin32]::SetWindowLong($script:ownHwnd, [RouteHudIslandWin32]::GWL_EXSTYLE, $ex -bor [RouteHudIslandWin32]::WS_EX_TOOLWINDOW -bor [RouteHudIslandWin32]::WS_EX_NOACTIVATE)
    [void][RouteHudIslandWin32]::ShowWindow($script:ownHwnd, [RouteHudIslandWin32]::SW_SHOWNA)
    [void][RouteHudIslandWin32]::SetWindowPos($script:ownHwnd, [IntPtr](-1), 0, 0, 0, 0, [RouteHudIslandWin32]::SWP_NOMOVE -bor [RouteHudIslandWin32]::SWP_NOSIZE -bor [RouteHudIslandWin32]::SWP_NOACTIVATE -bor [RouteHudIslandWin32]::SWP_SHOWWINDOW)
    Apply-Theme "light"
    Update-OpacityAndModeText
    Write-Log ("Island v5.4 Init OK HWND={0} Visible={1} AllWindows={2}" -f $script:ownHwnd, [RouteHudIslandWin32]::IsWindowVisible($script:ownHwnd), $script:allWindowsMode)
})

$win.Add_Closed({
    Write-Log "Island Closed"
    try { if ($dataTimer) { $dataTimer.Stop() } } catch {}
    try { if ($posTimer) { $posTimer.Stop() } } catch {}
    try { Clear-AllMiniPills } catch {}
    try { if ($script:httpClient) { $script:httpClient.Dispose() } } catch {}
    try { $trayIcon.Visible = $false; $trayIcon.Dispose() } catch {}
    try { $mutex.ReleaseMutex(); $mutex.Dispose() } catch {}
})

$islandShell.Add_MouseLeftButtonDown({
    param($s, $e)
    $src = $e.OriginalSource
    while ($src -and $src -ne $islandShell) {
        if ($src -is [System.Windows.Controls.Primitives.ButtonBase] -or $src -is [System.Windows.Controls.ComboBox] -or $src -is [System.Windows.Controls.ComboBoxItem]) { return }
        if ($src -is [System.Windows.Media.Visual]) { $src = [System.Windows.Media.VisualTreeHelper]::GetParent($src) }
        else { break }
    }
    $pt = New-Object RouteHudIslandWin32+POINT
    [void][RouteHudIslandWin32]::GetCursorPos([ref]$pt)
    $r = New-Object RouteHudIslandWin32+RECT
    [void][RouteHudIslandWin32]::GetWindowRect($script:ownHwnd, [ref]$r)
    $script:isDragging = $true
    $script:dragMoved = $false
    $script:dragStartCursorX = $pt.X
    $script:dragStartWinLeftPx = $r.Left
    [void]$islandShell.CaptureMouse()
})

$islandShell.Add_MouseMove({
    if (-not $script:isDragging) { return }
    $pt = New-Object RouteHudIslandWin32+POINT
    [void][RouteHudIslandWin32]::GetCursorPos([ref]$pt)
    $dx = $pt.X - $script:dragStartCursorX
    if ([Math]::Abs($dx) -ge 4) { $script:dragMoved = $true }
    if (-not $script:dragMoved) { return }

    $ownR = New-Object RouteHudIslandWin32+RECT
    [void][RouteHudIslandWin32]::GetWindowRect($script:ownHwnd, [ref]$ownR)
    $hostW = $ownR.Right - $ownR.Left
    $halfHost = $hostW / 2.0

    $r = $script:trackedRect
    if (($r.Right - $r.Left) -lt 260) { return }
    $minCenter = $r.Left + 120
    $maxCenter = [Math]::Max($minCenter + 10, $r.Right - 265)
    $curCenter = ($script:dragStartWinLeftPx + $dx) + $halfHost
    $clampedCenter = [Math]::Max($minCenter, [Math]::Min($maxCenter, $curCenter))
    $script:horizontalRatio = ($clampedCenter - $minCenter) / [double]($maxCenter - $minCenter)
    $newX = [int]($clampedCenter - $halfHost)
    $scr = [System.Windows.Forms.Screen]::FromPoint([System.Drawing.Point]::new(($r.Left + $r.Right) / 2, ($r.Top + $r.Bottom) / 2))
    $newY = [int][Math]::Max($scr.WorkingArea.Top, $r.Top)
    $script:lastPosX = $newX; $script:lastPosY = $newY
    [void][RouteHudIslandWin32]::SetWindowPos($script:ownHwnd, [IntPtr](-1), $newX, $newY, 0, 0, [RouteHudIslandWin32]::SWP_NOSIZE -bor [RouteHudIslandWin32]::SWP_NOACTIVATE)
})

$islandShell.Add_MouseLeftButtonUp({
    if ($script:isDragging) {
        $wasDrag = $script:dragMoved
        $script:isDragging = $false
        $islandShell.ReleaseMouseCapture()
        if (-not $wasDrag -and $script:islandState -ne "expanded") { Set-IslandState "expanded" }
    }
})

$islandShell.Add_MouseEnter({
    if ($script:isDragging) { return }
    $script:leaveTicks = 0
    Set-IslandState "expanded"
})

$expIpText.Add_MouseLeftButtonUp({
    if ($script:ipInfo -and $script:ipInfo.ip) {
        [System.Windows.Clipboard]::SetText($script:ipInfo.ip)
        $expIpText.Text = "已复制: $($script:ipInfo.ip)"
    }
})

$btnDirect.Add_Click({ Apply-Route "direct" })
$btnDefault.Add_Click({ Apply-Route "default" })
$btnModeToggle.Add_Click({ Cycle-DisplayMode })
$btnScopeToggle.Add_Click({ Toggle-ScopeMode })
$btnThemeToggle.Add_Click({ Toggle-Theme })
$btnCenterPos.Add_Click({ $script:horizontalRatio = 0.50; $script:lastPosX = -99999 })
$btnOpenPanel.Add_Click({ Start-Process "$apiBase/" })
$nodeCombo.Add_SelectionChanged({
    if ($script:suppressCombo) { return }
    if ($nodeCombo.SelectedIndex -gt 0 -and $nodeCombo.SelectedItem) {
        Apply-Route "node" ([string]$nodeCombo.SelectedItem)
    }
})

$ignoreClasses = @("Shell_TrayWnd", "Progman", "WorkerW", "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow", "Shell_SecondaryTrayWnd")

function Update-ContentForHwnd([IntPtr]$hwnd) {
    $d = Get-RouteDisplayForHwnd $hwnd
    if (-not $d) { return }

    $script:currentProc = $d.Proc
    $info = $d.Info
    $conns = if ($info) { $info.active_connections } else { 0 }

    $expAppName.Text = $d.Display
    $expProcMeta.Text = "$($d.Proc) · $conns 条活跃连接"

    $inToast = (Get-Date) -lt $script:toastUntil
    if (-not $inToast) { $compactAppText.Text = $d.Display }

    if ($info -and $info.leak_warning) {
        $expDot.Fill = $bRed; $peekAccentBar.Background = $bRed
        $expStatusText.Text = "混合异常"; $expStatusText.Foreground = $script:tRed
        if (-not $inToast) {
            $compactDot.Fill = $bRed
            $compactRouteText.Text = "混合走向"; $compactRouteText.Foreground = $script:tRed
            $compactRightHint.Text = "!"
        }
    } elseif ($d.IsDirect) {
        $expDot.Fill = $bGreen; $peekAccentBar.Background = $bGreen
        $expStatusText.Text = "固定直连"; $expStatusText.Foreground = $script:tGreen
        $expIpText.Text = "本地网络（直连）"
        $expEnvText.Text = "DIRECT"; $expEnvText.Foreground = $script:tGreen
        $expGeoText.Text = "不经过代理，直接连接目标服务"
        if (-not $inToast) {
            $compactDot.Fill = $bGreen
            $compactRouteText.Text = "DIRECT"; $compactRouteText.Foreground = $script:tGreen
            $compactRightHint.Text = ""
        }
    } else {
        $nodeLabel = if ($d.BoundNode) { $d.BoundNode } elseif ($info -and $info.actual_outbounds -and $info.actual_outbounds.Count -gt 0) { $info.actual_outbounds[0] } elseif ($script:ipInfo -and $script:ipInfo.node) { $script:ipInfo.node } else { "默认代理" }
        $expDot.Fill = $bBlue; $peekAccentBar.Background = $bBlue
        $expStatusText.Text = if ($d.BoundNode) { "固定节点" } else { "代理出口" }
        $expStatusText.Foreground = $script:tBlue
        if (-not $inToast) {
            $compactDot.Fill = $bBlue
            $compactRouteText.Text = $nodeLabel; $compactRouteText.Foreground = $script:tBlue
            $compactRightHint.Text = if ($script:ipInfo -and $script:ipInfo.countryCode) { $script:ipInfo.countryCode } else { "" }
        }
        if ($script:ipInfo -and $script:ipInfo.ip) {
            $expIpText.Text = if ($d.BoundNode) { "兜底 IP: $($script:ipInfo.ip)" } else { $script:ipInfo.ip }
            $scoreTxt = if ($null -ne $script:ipInfo.fraudScore) { "风险 $($script:ipInfo.fraudScore) · $($script:ipInfo.envLabel)" } else { $script:ipInfo.envLabel }
            $expEnvText.Text = $scoreTxt
            $expEnvText.Foreground = if ($script:ipInfo.envLevel -eq "clean") { $script:tGreen } elseif ($script:ipInfo.envLevel -eq "datacenter") { $script:tAmber } else { $script:tRed }
            $loc = @($script:ipInfo.country, $script:ipInfo.region, $script:ipInfo.city) | Where-Object { $_ }
            $expGeoText.Text = ($loc -join " · ") + " · " + $script:ipInfo.isp
        }
    }

    if (-not $nodeCombo.IsDropDownOpen) {
        $script:suppressCombo = $true
        if ($d.BoundNode) {
            $idx = $nodeCombo.Items.IndexOf($d.BoundNode)
            $nodeCombo.SelectedIndex = if ($idx -gt 0) { $idx } else { 0 }
        } else { $nodeCombo.SelectedIndex = 0 }
        $script:suppressCombo = $false
    }
}

$dataTimer = New-Object System.Windows.Threading.DispatcherTimer
$dataTimer.Interval = [TimeSpan]::FromSeconds(2)
$dataTimer.Add_Tick({ Start-BackendPoll })
$dataTimer.Start()

$posTimer = New-Object System.Windows.Threading.DispatcherTimer
$posTimer.Interval = [TimeSpan]::FromMilliseconds(16)
$posTimer.Add_Tick({
    try {
        Harvest-AsyncTasks
        if ($script:isDragging -or $script:ownHwnd -eq [IntPtr]::Zero) { return }

        $over = $islandShell.IsMouseOver -or $nodeCombo.IsDropDownOpen
        if ($script:islandState -eq "expanded" -and -not $over) {
            $script:leaveTicks++
            if ($script:leaveTicks -ge 14) {
                $next = if ((Get-Date) -lt $script:toastUntil) { "toast" } elseif ($script:displayMode -eq "peek") { "peek" } else { "compact" }
                Set-IslandState $next
            }
        } elseif ($over) {
            $script:leaveTicks = 0
        } elseif ($script:islandState -eq "toast" -and (Get-Date) -ge $script:toastUntil) {
            $nextState = if ($script:displayMode -eq "peek") { "peek" } else { "compact" }
            Set-IslandState $nextState
            if ($script:trackedHwnd -ne [IntPtr]::Zero) { Update-ContentForHwnd $script:trackedHwnd }
        }

        $fg = [RouteHudIslandWin32]::GetForegroundWindow()

        # 每 3 帧（~48ms）同步其他可见窗口的副窗胶囊（低 CPU，同时多窗并排跟手）
        $script:miniTickCounter++
        if ($script:miniTickCounter -ge 3) {
            $script:miniTickCounter = 0
            Sync-AllWindowMiniPills $fg
        }

        if ($fg -ne [IntPtr]::Zero -and $fg -ne $script:ownHwnd) {
            if ([RouteHudIslandWin32]::IsIconic($fg)) {
                if (-not $script:isHiddenByWin) { $script:isHiddenByWin = $true; Update-OpacityAndModeText }
                return
            }

            if ($fg -ne $script:trackedHwnd) {
                $sb = New-Object System.Text.StringBuilder 128
                [void][RouteHudIslandWin32]::GetClassName($fg, $sb, 128)
                if ($ignoreClasses -contains $sb.ToString()) {
                    if (-not $script:isHiddenByWin) { $script:isHiddenByWin = $true; Update-OpacityAndModeText }
                    return
                }
                $script:trackedHwnd = $fg
                Update-ContentForHwnd $fg
            }

            if ($script:islandState -eq "expanded" -or $over) { return }

            $rect = New-Object RouteHudIslandWin32+RECT
            $hr = [RouteHudIslandWin32]::DwmGetWindowAttribute($fg, [RouteHudIslandWin32]::DWMWA_EXTENDED_FRAME_BOUNDS, [ref]$rect, 16)
            if ($hr -ne 0) { [void][RouteHudIslandWin32]::GetWindowRect($fg, [ref]$rect) }

            $scr = [System.Windows.Forms.Screen]::FromPoint([System.Drawing.Point]::new(($rect.Left + $rect.Right) / 2, ($rect.Top + $rect.Bottom) / 2))
            $isFs = ($rect.Left -le $scr.Bounds.Left -and $rect.Top -le $scr.Bounds.Top -and $rect.Right -ge $scr.Bounds.Right -and $rect.Bottom -ge $scr.Bounds.Bottom)
            if ($isFs -and $script:currentProc -notmatch '^(msedge|chrome|firefox|Code|Antigravity|language_server)\.exe$') {
                if (-not $script:isHiddenByWin) { $script:isHiddenByWin = $true; Update-OpacityAndModeText }
                return
            }

            if ($script:isHiddenByWin) { $script:isHiddenByWin = $false; Update-OpacityAndModeText }

            if (($rect.Right - $rect.Left) -lt 260 -or ($rect.Bottom - $rect.Top) -lt 140) { return }
            $script:trackedRect = $rect

            $ownR = New-Object RouteHudIslandWin32+RECT
            [void][RouteHudIslandWin32]::GetWindowRect($script:ownHwnd, [ref]$ownR)
            $hostW = $ownR.Right - $ownR.Left
            if ($hostW -lt 200) { $hostW = 400 }
            $halfHost = $hostW / 2.0

            $minCenter = $rect.Left + 120
            $maxCenter = [Math]::Max($minCenter, $rect.Right - 265)
            $targetCenter = $minCenter + ($maxCenter - $minCenter) * $script:horizontalRatio
            $targetX = [int]($targetCenter - $halfHost)
            $targetY = [int][Math]::Max($scr.WorkingArea.Top, $rect.Top)

            if ($targetX -ne $script:lastPosX -or $targetY -ne $script:lastPosY) {
                $script:lastPosX = $targetX; $script:lastPosY = $targetY
                [void][RouteHudIslandWin32]::SetWindowPos($script:ownHwnd, [IntPtr](-1), $targetX, $targetY, 0, 0, [RouteHudIslandWin32]::SWP_NOSIZE -bor [RouteHudIslandWin32]::SWP_NOACTIVATE)
            }
        }
    } catch {
        Write-Log ("Pos err: " + $_.Exception.Message)
    }
})
$posTimer.Start()

Start-BackendPoll
$win.ShowDialog() | Out-Null
