# RouteHUD Dynamic Island v0.5-preview — 支持「仅当前窗口 / 全部窗口」双模式切换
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
Set-Content -Path $logPath -Value ("=== RouteHUD Dynamic Island v0.5-preview Start {0} (PID={1}) ===" -f (Get-Date), $PID) -Encoding UTF8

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
    public const int WS_EX_TRANSPARENT = 0x00000020;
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
                  <TextBlock x:Name="ExpAppName" Text="RouteHUD" Foreground="{DynamicResource TextPrimary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="14" FontWeight="Bold" MaxWidth="166" TextTrimming="CharacterEllipsis"/>
                </StackPanel>
                <TextBlock x:Name="ExpProcMeta" Text="等待活动窗口…" Foreground="{DynamicResource TextMuted}" FontFamily="Consolas, Microsoft YaHei UI" FontSize="10.5" Margin="14.5,2,0,0" TextTrimming="CharacterEllipsis"/>
              </StackPanel>
              <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Top">
                <Button x:Name="BtnHideApp" Content="隐藏此应用" Style="{StaticResource IslandGhostBtn}" Margin="0,0,4,0" ToolTip="隐藏此应用的所有胶囊，可在管理面板的「灵动岛设置」中恢复"/>
                <Border VerticalAlignment="Center" CornerRadius="99" Padding="8.5,2.5" Background="{DynamicResource PillBadgeBg}" BorderBrush="{DynamicResource PillBadgeBorder}" BorderThickness="0.8">
                  <TextBlock x:Name="ExpStatusText" Text="代理" Foreground="#2563EB" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="10.5" FontWeight="SemiBold"/>
                </Border>
              </StackPanel>
            </Grid>

            <Border CornerRadius="10" Background="{DynamicResource CardBg}" BorderBrush="{DynamicResource CardBorder}" BorderThickness="0.8" Padding="11,8" Margin="0,0,0,10">
              <StackPanel>
                <TextBlock x:Name="ExpIpText" Text="兜底 IP：等待检测" Foreground="{DynamicResource TextPrimary}" FontFamily="Consolas, Microsoft YaHei UI" FontSize="13" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"/>
                <TextBlock x:Name="ExpFixedIpText" Text="固定 IP：等待连接" Foreground="{DynamicResource TextPrimary}" FontFamily="Consolas, Microsoft YaHei UI" FontSize="13" FontWeight="SemiBold" Margin="0,3,0,0" TextTrimming="CharacterEllipsis"/>
                <TextBlock x:Name="ExpActualText" Text="实际出口：等待连接" Foreground="{DynamicResource TextSecondary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11.5" Margin="0,4,0,0" TextTrimming="CharacterEllipsis"/>
                <Grid Margin="0,4,0,0">
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="Auto"/>
                  </Grid.ColumnDefinitions>
                  <TextBlock x:Name="ExpGeoText" Text="等待数据…" Foreground="{DynamicResource TextSecondary}" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="11" VerticalAlignment="Center" TextTrimming="CharacterEllipsis"/>
                  <Border x:Name="ExpEnvBadge" Grid.Column="1" CornerRadius="99" Padding="7,1" Background="{DynamicResource EnvBadgeBg}" BorderBrush="{DynamicResource EnvBadgeBorder}" BorderThickness="0.8">
                    <TextBlock x:Name="ExpEnvText" Foreground="#16A34A" FontFamily="Microsoft YaHei UI, Segoe UI" FontSize="10" FontWeight="SemiBold"/>
                  </Border>
                </Grid>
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
$expFixedIpText   = $win.FindName("ExpFixedIpText")
$expActualText    = $win.FindName("ExpActualText")
$expEnvBadge      = $win.FindName("ExpEnvBadge")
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
$btnHideApp       = $win.FindName("BtnHideApp")
$script:hiddenApps = @{}
$script:hiddenTask = $null
$script:hidePost = $null
$script:hideContent = $null
$script:windowProc = ""
$script:visibilityLoaded = $false

$apiBase = "http://127.0.0.1:17080"

$httpHandler = New-Object System.Net.Http.HttpClientHandler
$httpHandler.UseProxy = $false
$script:httpClient = New-Object System.Net.Http.HttpClient($httpHandler)
$script:httpClient.Timeout = [TimeSpan]::FromSeconds(4)
$script:routeClient = [System.Net.Http.HttpClient]::new($httpHandler, $false)
$script:routeClient.Timeout = [TimeSpan]::FromSeconds(120)
$script:routeContent = $null
$script:clientIdentity = ""

$script:controllerReady = $false
$script:routingReady = $false
$script:controllerLabel = "检测中"
$script:controllerKey = ""
$script:appsByProc = @{}
$script:exits = [Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
$script:fallbackNode = ""
$script:receipt = $null
$script:appsFailed = $false
$script:nodesKey = ""
$script:currentProc = ""
$script:trackedHwnd = [IntPtr]::Zero
$script:trackedRect = New-Object RouteHudIslandWin32+RECT
$script:ownHwnd = [IntPtr]::Zero

$script:theme = "light"            # "light" (苹果磨砂白) | "dark" (黑曜石暗夜)
$script:displayMode = "fade"       # "fade" (悬停淡入) | "always" (常驻显示) | "peek" (顶边半隐藏)
$script:hudEnabled = $true         # $false = 彻底关闭桌面悬浮胶囊（仅使用 Web 面板）
$script:allWindowsMode = $false    # $true = 全部可见窗口都显示 | $false = 仅当前选中主窗口显示（默认）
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
$script:statusTask = $null
$script:postTask = $null
$script:postProc = ""
$script:settingsPost = $null
$script:settingsContent = $null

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

function Get-WindowProcessName([IntPtr]$hwnd) {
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
    return $procName
}

function Set-ExitRow($field, [string]$title, [string]$node, [string]$placeholder) {
    $field.Tag = $null
    $field.Cursor = [Windows.Input.Cursors]::Arrow
    $field.ToolTip = $null
    $value = $placeholder
    if ($node -eq "DIRECT") {
        $value = "直连"
    } elseif ($node) {
        $probe = $script:exits[$node]
        $field.ToolTip = $node
        if ($probe.ip) {
            $value = $probe.ip
            $field.Tag = $probe.ip
            $field.Cursor = [Windows.Input.Cursors]::Hand
            $field.ToolTip = "$node · $value · 点击复制节点探测 IP"
        } elseif ($probe.error) {
            $value = "检测失败"
        } elseif ($probe.pending -or $script:nodes.Contains($node)) {
            $value = "检测中…"
        } else {
            $value = "节点不可用"
        }
    }
    $field.Text = $title + "：" + $value
}

function Get-RouteBrushes([string]$color) {
    switch ($color) {
        "red"   { return @{ Dot = $bRed; Text = $script:tRed } }
        "green" { return @{ Dot = $bGreen; Text = $script:tGreen } }
        "amber" { return @{ Dot = $bAmber; Text = $script:tAmber } }
        default { return @{ Dot = $bBlue; Text = $script:tBlue } }
    }
}

function Get-RouteDisplayForHwnd([IntPtr]$hwnd) {
    $procName = Get-WindowProcessName $hwnd
    if (-not $procName) { return $null }
    $lookupKey = $procName.ToLowerInvariant()
    $info = $script:appsByProc[$lookupKey]
    if (-not $info -and $lookupKey -eq "antigravity.exe") {
        $info = $script:appsByProc["language_server.exe"]
        if ($info) { $procName = "language_server.exe" }
    }
    $displayName = if ($info -and $info.display_name) { $info.display_name } else { $procName -replace '\.exe$','' }
    $route = $info.configured_route
    $boundNode = if ($route.kind -eq "node") { $route.name }
    $expected = if ($route.kind -eq "direct") { "DIRECT" } elseif ($boundNode) { $boundNode } else { $script:fallbackNode }
    $observed = @($info.observed_outbounds | Where-Object { $_ })
    $actual = if ($observed.Count -eq 1) { $observed[0] }
    $status = "跟随默认"
    $color = "blue"
    if (-not $script:controllerReady) {
        $status = $script:controllerLabel; $color = "amber"
    } elseif ($script:postTask -and $script:postProc -eq $procName -and $script:postClient -ceq $script:clientIdentity) {
        $status = if ($script:routingReady) { "应用中…" } else { "保存中…" }
        $color = "amber"
    } elseif ($script:receipt -and $script:receipt.proc -eq $procName -and (Get-Date) -lt $script:receipt.until) {
        $status = $script:receipt.status; $color = $script:receipt.color
    } elseif ($script:appsFailed) {
        $status = "读取失败"; $color = "amber"
    } elseif ($info.draft_route -or $info.pending_apply) {
        $status = if ($script:routingReady) { "待应用" } else { "待启用" }
        $color = "amber"
    } elseif (-not $script:routingReady) {
        $status = if ($boundNode -or $route.kind -eq "direct") { "未启用" } else { "实时监控" }
        $color = "amber"
    } elseif ($observed.Count -gt 1) {
        $status = "混合出口"; $color = "red"
    } elseif ($actual -eq "UNKNOWN" -or (-not $actual -and ($boundNode -or $route.kind -eq "direct"))) {
        $status = "待验证"; $color = "amber"
    } elseif ($actual -and $expected -and $actual -cne $expected) {
        $status = "未生效"; $color = "red"
    } elseif ($actual -and ($boundNode -or $route.kind -eq "direct") -and -not $info.fixed_rule_matched) {
        $status = "待验证"; $color = "amber"
    } elseif ($actual -and $expected) {
        if ($boundNode -or $route.kind -eq "direct") { $status = "已生效" }
        $color = "green"
    }
    $label = if ($color -in "red","amber" -and $status -ne "实时监控") { $status }
             elseif ($actual) { $actual } else { $status }
    return @{ Proc = $procName; WindowProc = $lookupKey; Display = $displayName; Info = $info; BoundNode = $boundNode
              Observed = $observed; Actual = $actual; Status = $status; Color = $color; Label = $label }
}

function Sync-AllWindowMiniPills([IntPtr]$activeFg) {
    if (-not $script:hudEnabled -or -not $script:allWindowsMode) {
        if ($script:miniPool.Count -gt 0) { Clear-AllMiniPills }
        return
    }
    $visible = [RouteHudIslandWin32]::ListVisibleTopWindows([uint32]$PID)
    $keepKeys = @{}
    foreach ($h in $visible) {
        if ($h -eq $activeFg -or $h -eq $script:ownHwnd) { continue }
        if ($script:hiddenApps.Count -gt 0) {
            $name = Get-WindowProcessName $h
            if (-not $name -or $script:hiddenApps.ContainsKey($name)) { continue }
        }
        $k = $h.ToInt64()
        $keepKeys[$k] = $true
        $entry = Get-OrCreateMiniPill $h

        if ($entry.LastVer -ne $script:appsVersion) {
            $entry.LastVer = $script:appsVersion
            $d = Get-RouteDisplayForHwnd $h
            if ($d) {
                $entry.App.Text = $d.Display
                $entry.Route.Text = $d.Label
                $style = Get-RouteBrushes $d.Color
                $entry.Dot.Fill = $style.Dot
                $entry.Route.Foreground = $style.Text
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
    if ($script:miEnabled) {
        $script:miEnabled.Text = if ($script:hudEnabled) { "桌面灵动岛：已开启（点此彻底关闭）" } else { "桌面灵动岛：已关闭（点此开启）" }
    }
    if ($script:miMode) { $script:miMode.Text = "显示模式：$mLbl（点此切换）" }
    if ($script:miScope) { $script:miScope.Text = "显示范围：$sLbl（点此切换）" }

    foreach ($entry in $script:miniPool.Values) {
        $entry.Win.Opacity = if ($entry.Hovered) { 1.0 } elseif ($script:displayMode -eq "fade") { 0.42 } elseif ($script:displayMode -eq "peek") { 0.24 } else { 0.94 }
    }

    $win.IsHitTestVisible = -not $script:isHiddenByWin
    if ($script:ownHwnd -ne [IntPtr]::Zero -and $script:islandPassThrough -ne $script:isHiddenByWin) {
        $script:islandPassThrough = $script:isHiddenByWin
        $ex = [RouteHudIslandWin32]::GetWindowLong($script:ownHwnd, [RouteHudIslandWin32]::GWL_EXSTYLE)
        $mask = [RouteHudIslandWin32]::WS_EX_TRANSPARENT
        $nextStyle = if ($script:isHiddenByWin) { $ex -bor $mask } else { $ex -band (-bnot $mask) }
        [void][RouteHudIslandWin32]::SetWindowLong($script:ownHwnd, [RouteHudIslandWin32]::GWL_EXSTYLE, $nextStyle)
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
    [System.Windows.Controls.ToolTipService]::SetIsEnabled($islandShell, $state -ne "expanded")

    if ($state -eq "expanded") {
        $peekView.Visibility = [System.Windows.Visibility]::Collapsed
        $compactView.Visibility = [System.Windows.Visibility]::Collapsed
        $expandedView.Visibility = [System.Windows.Visibility]::Visible
        Animate-Island 372 278 19 205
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
    $compactRightHint.Text = ""
    $compactRouteText.Text = $detail
    $compactRouteText.Foreground = $textBrush
    $script:toastUntil = (Get-Date).AddSeconds($seconds)
    if ($script:islandState -ne "expanded") { Set-IslandState "toast" }
}

function Set-HiddenApps($names) {
    $next = @{}
    foreach ($name in $names) { if ($name) { $next[$name] = $true } }
    $script:hiddenApps = $next
    $script:visibilityLoaded = $true
    if ($script:windowProc -and $next.ContainsKey($script:windowProc)) {
        Hide-TrackedIsland
    }
}

function Hide-TrackedIsland {
    if ($script:isHiddenByWin -and $script:islandState -ne "expanded") { return }
    $script:isHiddenByWin = $true
    $nodeCombo.IsDropDownOpen = $false
    $script:toastUntil = [DateTime]::MinValue
    if ($script:displayMode -eq "peek") { Set-IslandState "peek" }
    else { Set-IslandState "compact" }
}

function Apply-HudSettings($settings) {
    if ($null -eq $settings) { return }
    if ($null -ne $settings.hud_enabled) {
        $nextEnabled = [bool]$settings.hud_enabled
        if ($script:hudEnabled -ne $nextEnabled) {
            $script:hudEnabled = $nextEnabled
            if (-not $script:hudEnabled) {
                Clear-AllMiniPills
                Hide-TrackedIsland
            }
        }
    }
    if ($settings.hud_scope -eq "all" -or $settings.hud_scope -eq "active") {
        $nextAll = ($settings.hud_scope -eq "all")
        if ($script:allWindowsMode -ne $nextAll) {
            $script:allWindowsMode = $nextAll
            if (-not $script:allWindowsMode) { Clear-AllMiniPills }
        }
    }
    Update-OpacityAndModeText
}

function Send-HudSettings($payload) {
    if ($script:settingsPost) { return }
    try {
        $json = $payload | ConvertTo-Json -Compress
        $script:settingsContent = New-Object System.Net.Http.StringContent($json, [System.Text.Encoding]::UTF8, "application/json")
        $script:settingsPost = $script:httpClient.PostAsync("$apiBase/api/hud/settings", $script:settingsContent)
    } catch {
        if ($script:settingsContent) { $script:settingsContent.Dispose(); $script:settingsContent = $null }
    }
}

function Start-BackendPoll {
    if (-not $script:hiddenTask -and -not $script:hidePost -and -not $script:settingsPost) {
        $script:hiddenTask = $script:httpClient.GetStringAsync("$apiBase/api/hud/hidden")
    }
    if ($null -eq $script:statusTask) {
        $proc = [Uri]::EscapeDataString([string]$script:currentProc)
        $script:statusTask = $script:httpClient.GetStringAsync("$apiBase/api/status?hud=1&process=$proc")
    }
    if ($script:controllerReady -and $null -eq $script:appsTask) {
        $script:appsTask = $script:httpClient.GetStringAsync("$apiBase/api/apps")
    }
}

function Harvest-AsyncTasks {
    $changed = $false
    if ($script:hiddenTask -and $script:hiddenTask.IsCompleted) {
        try {
            $settings = $script:hiddenTask.GetAwaiter().GetResult() | ConvertFrom-Json
            Set-HiddenApps $settings.hidden_apps
            Apply-HudSettings $settings
        } catch {
            # Keep the last known exclusions while the backend restarts.
            $script:visibilityLoaded = $true
        }
        $script:hiddenTask = $null
    }
    if ($script:settingsPost -and $script:settingsPost.IsCompleted) {
        $response = $null
        try {
            $response = $script:settingsPost.GetAwaiter().GetResult()
            [void]$response.EnsureSuccessStatusCode()
            $settings = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
            Apply-HudSettings $settings
        } catch {} finally {
            if ($response) { $response.Dispose() }
            if ($script:settingsContent) { $script:settingsContent.Dispose(); $script:settingsContent = $null }
            $script:settingsPost = $null
        }
    }
    if ($script:hidePost -and $script:hidePost.IsCompleted) {
        $response = $null
        try {
            $response = $script:hidePost.GetAwaiter().GetResult()
            [void]$response.EnsureSuccessStatusCode()
            $settings = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
            Set-HiddenApps $settings.hidden_apps
        } catch {
            Show-LiveToast "RouteHUD" "隐藏失败，请重试" $bRed $script:tRed 3
        } finally {
            if ($response) { $response.Dispose() }
            $script:hideContent.Dispose()
            $script:hideContent = $null
            $script:hidePost = $null
            $btnHideApp.IsEnabled = $true
        }
    }
    if ($script:appsTask -and $script:appsTask.IsCompleted) {
        try {
            $apps = $script:appsTask.GetAwaiter().GetResult() | ConvertFrom-Json
            $map = @{}
            foreach ($a in $apps) { if ($a.process_name) { $map[$a.process_name.ToLowerInvariant()] = $a } }
            $script:appsByProc = $map
            $script:appsFailed = $false
            if ($script:receipt -and $script:receipt.refresh) { $script:receipt = $null }
        } catch {
            $script:appsByProc = @{}
            $script:appsFailed = $true
        }
        $changed = $true
        $script:appsTask = $null
    }
    if ($script:statusTask -and $script:statusTask.IsCompleted) {
        $st = $null
        if ($script:statusTask.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
            try { $st = $script:statusTask.Result | ConvertFrom-Json } catch {}
        }
        $script:controllerReady = [bool]$st.connected
        $script:exits.Clear()
        $script:nodes = @($st.nodes)
        $script:fallbackNode = [string]$st.fallback.leaf
        foreach ($row in $st.hud_exits) {
            if ($row.node) { $script:exits[$row.node] = $row }
        }
        $changed = $true
        $script:clientIdentity = $st.client_identity
        $script:routingReady = $script:controllerReady -and $st.override_ready -and $st.mode -eq "rule"
        $script:controllerLabel = switch ($st.detection_status) {
            "auth" { "需要密钥" }
            "ambiguous" { "选择客户端" }
            "blocked" { "已排除" }
            default { "未连接" }
        }
        $key = "$($st.client_name)|$($st.controller_url)|$($st.connected)|$($st.detection_status)|$($script:routingReady)|$($script:clientIdentity)"
        if ($script:controllerKey -ne $key) {
            $script:controllerKey = $key
            $script:appsByProc = @{}
            $script:receipt = $null
            $script:appsFailed = $false
            $script:appsTask = $null
            $btnOpenPanel.Content = if ($script:controllerReady -and -not $script:routingReady) { "启用分流 ↗" } else { "面板 ↗" }
            $nodeCombo.ToolTip = if ($script:routingReady) { "选择本应用的固定出口" } else { "先保存选择，启用分流后在面板应用" }
            $nodeCombo.IsDropDownOpen = $false
        }
        if (-not $nodeCombo.IsDropDownOpen) {
            $available = if ($st.override_ready -and $null -ne $st.app_nodes) { $st.app_nodes } else { $st.nodes }
            $newNodes = @($available | Where-Object { $_ })
            $newKey = "$($script:controllerReady)|$($script:routingReady)|" + ($newNodes -join "`n")
            if ($newKey -cne $script:nodesKey) {
                $script:nodesKey = $newKey
                $script:suppressCombo = $true
                $nodeCombo.Items.Clear()
                $prompt = if (-not $script:controllerReady) { "等待客户端连接" }
                          elseif (-not $newNodes.Count) { "无可用节点，请更新覆写" }
                          elseif ($script:routingReady) { "— 选择固定节点 —" }
                          else { "选择节点 · 待启用分流" }
                [void]$nodeCombo.Items.Add($prompt)
                foreach ($n in $newNodes) { [void]$nodeCombo.Items.Add($n) }
                $nodeCombo.SelectedIndex = 0
                $script:suppressCombo = $false
                $changed = $true
            }
        }
        Update-RouteControls
        $script:statusTask = $null
    }
    if ($script:postTask -and $script:postTask.IsCompleted) {
        $respMsg = $null
        $status = "设置失败"
        $color = "red"
        $reason = "请求失败，请检查 RouteHUD 后台连接"
        try {
            $respMsg = $script:postTask.GetAwaiter().GetResult()
            $j = $respMsg.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
            $reason = if ($j.error) { $j.error } else { $j.message }
            if ($respMsg.IsSuccessStatusCode) {
                if ($j.applied -eq $true) {
                    $status = "已下发"; $color = "blue"
                } elseif ($j.draft) {
                    $status = if ($j.cleared) { "已取消预选" } else { "待启用" }
                    $color = "amber"
                } elseif ($j.applied -eq $false) {
                    $status = "待应用"; $color = "amber"
                }
            }
        } catch {
            $reason = "请求失败，请检查 RouteHUD 后台连接"
        } finally {
            if ($respMsg) { $respMsg.Dispose() }
        }
        if ($script:postClient -ceq $script:clientIdentity) {
            $script:receipt = @{ proc = $script:postProc; status = $status; color = $color; reason = $reason
                refresh = $color -ne "red"; until = (Get-Date).AddSeconds(8) }
            if ($script:postProc -eq $script:currentProc) {
                $expStatusText.Text = $status
                $style = Get-RouteBrushes $color
                Show-LiveToast ($script:postProc -replace '\.exe$','') $status $style.Dot $style.Text 2
            }
        }
        $changed = $true
        if ($script:routeContent) { $script:routeContent.Dispose(); $script:routeContent = $null }
        $script:postTask = $null
        Update-RouteControls
        $script:appsTask = $null
        $script:statusTask = $null
        Start-BackendPoll
    }
    if ($changed) {
        $script:appsVersion++
        if ($script:trackedHwnd -ne [IntPtr]::Zero) {
            Update-ContentForHwnd $script:trackedHwnd
        }
    }
}

function Update-RouteControls {
    $enabled = $script:controllerReady -and -not $script:postTask
    $btnDirect.IsEnabled = $enabled
    $btnDefault.IsEnabled = $enabled
    $nodeCombo.IsEnabled = $enabled -and $nodeCombo.Items.Count -gt 1
}

function Apply-Route([string]$kind, [string]$nodeName = $null) {
    if (-not $script:controllerReady -or $script:postTask) { return }
    if (-not $script:currentProc -or $script:currentProc -eq "未知进程") {
        Show-LiveToast "RouteHUD" "无法识别目标进程" $bAmber $script:tAmber 2
        return
    }
    $targetObj = if ($kind -eq "node") { @{ kind = "node"; name = $nodeName } } else { @{ kind = $kind } }
    $payload = (@{
        processName = $script:currentProc
        target = $targetObj
        closeExisting = $script:routingReady
        draft = -not $script:routingReady
        client = $script:clientIdentity
    } | ConvertTo-Json -Compress)
    try {
        $script:routeContent = New-Object System.Net.Http.StringContent($payload, [System.Text.Encoding]::UTF8, "application/json")
        $script:postProc = $script:currentProc
        $script:postClient = $script:clientIdentity
        $script:receipt = $null
        $script:postTask = $script:routeClient.PostAsync("$apiBase/api/app-route", $script:routeContent)
        Update-RouteControls
        $expStatusText.Text = if ($script:routingReady) { "应用中…" } else { "保存中…" }
        if ($script:trackedHwnd -ne [IntPtr]::Zero) { Update-ContentForHwnd $script:trackedHwnd }
    } catch {
        if ($script:routeContent) { $script:routeContent.Dispose(); $script:routeContent = $null }
        Update-RouteControls
        $script:receipt = @{ proc = $script:currentProc; status = "设置失败"; color = "red"; until = (Get-Date).AddSeconds(8); reason = "发送失败" }
        $expStatusText.Text = "设置失败"
        Show-LiveToast $script:currentProc "设置失败" $bRed $script:tRed 2
    }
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

function Toggle-HudEnabled {
    $script:hudEnabled = -not $script:hudEnabled
    if (-not $script:hudEnabled) {
        Clear-AllMiniPills
        Hide-TrackedIsland
    }
    Update-OpacityAndModeText
    Send-HudSettings @{ enabled = $script:hudEnabled }
    Write-Log ("HUD enabled switched: hudEnabled=" + $script:hudEnabled)
}

function Toggle-ScopeMode {
    $script:allWindowsMode = -not $script:allWindowsMode
    if (-not $script:allWindowsMode) { Clear-AllMiniPills }
    Update-OpacityAndModeText
    Send-HudSettings @{ scope = $(if ($script:allWindowsMode) { "all" } else { "active" }) }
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
$script:miEnabled = $trayMenu.Items.Add("桌面灵动岛：已开启（点此彻底关闭）")
$script:miEnabled.Add_Click({ Toggle-HudEnabled })
$script:miScope = $trayMenu.Items.Add("显示范围：仅当前窗（点此切换）")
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
    $script:isHiddenByWin = $true
    Apply-Theme "light"
    Update-OpacityAndModeText
    Write-Log ("Island v0.5-preview Init OK HWND={0} Visible={1} AllWindows={2}" -f $script:ownHwnd, [RouteHudIslandWin32]::IsWindowVisible($script:ownHwnd), $script:allWindowsMode)
})

$win.Add_Closed({
    Write-Log "Island Closed"
    try { if ($dataTimer) { $dataTimer.Stop() } } catch {}
    try { if ($posTimer) { $posTimer.Stop() } } catch {}
    try { Clear-AllMiniPills } catch {}
    try { if ($script:hideContent) { $script:hideContent.Dispose() } } catch {}
    try { if ($script:routeClient) { $script:routeClient.Dispose() } } catch {}
    try { if ($script:routeContent) { $script:routeContent.Dispose() } } catch {}
    try { if ($script:httpClient) { $script:httpClient.Dispose() } } catch {}
    try { $trayIcon.Visible = $false; $trayIcon.Dispose() } catch {}
    try { $mutex.ReleaseMutex(); $mutex.Dispose() } catch {}
})

$islandShell.Add_MouseLeftButtonDown({
    param($s, $e)
    $src = $e.OriginalSource
    while ($src -and $src -ne $islandShell) {
        if ($src -eq $expIpText -or $src -eq $expFixedIpText) { return }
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
    if ($script:isHiddenByWin -or $script:isDragging) { return }
    $script:leaveTicks = 0
    Set-IslandState "expanded"
})

foreach ($field in @($expIpText, $expFixedIpText)) {
    $field.Add_MouseLeftButtonUp({
        param($sender, $eventArgs)
        if ($sender.Tag) {
            [System.Windows.Clipboard]::SetText([string]$sender.Tag)
            $sender.Text = $sender.Text + "  已复制"
            $eventArgs.Handled = $true
        }
    })
}

$btnDirect.Add_Click({ Apply-Route "direct" })
$btnDefault.Add_Click({ Apply-Route "default" })
$btnModeToggle.Add_Click({ Cycle-DisplayMode })
$btnScopeToggle.Add_Click({ Toggle-ScopeMode })
$btnThemeToggle.Add_Click({ Toggle-Theme })
$btnCenterPos.Add_Click({ $script:horizontalRatio = 0.50; $script:lastPosX = -99999 })
$btnOpenPanel.Add_Click({
    if ($script:controllerReady -and -not $script:routingReady) { Start-Process "$apiBase/#setup" }
    else { Start-Process "$apiBase/" }
})
$btnHideApp.Add_Click({
    $name = Get-WindowProcessName $script:trackedHwnd
    if (-not $name -or $script:hidePost -or $name -ne $script:windowProc) { return }
    $payload = @{ processName = $name; hidden = $true } | ConvertTo-Json -Compress
    $script:hideContent = [System.Net.Http.StringContent]::new($payload, [Text.Encoding]::UTF8, "application/json")
    $script:hiddenTask = $null
    $btnHideApp.IsEnabled = $false
    $script:hidePost = $script:httpClient.PostAsync("$apiBase/api/hud/hidden", $script:hideContent)
})
$nodeCombo.Add_SelectionChanged({
    if ($script:suppressCombo) { return }
    if ($nodeCombo.SelectedIndex -gt 0 -and $nodeCombo.SelectedItem) {
        Apply-Route "node" ([string]$nodeCombo.SelectedItem)
    }
})

$ignoreClasses = @("Shell_TrayWnd", "Progman", "WorkerW", "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow", "Shell_SecondaryTrayWnd")

function Update-ContentForHwnd([IntPtr]$hwnd) {
    $d = Get-RouteDisplayForHwnd $hwnd
    if (-not $d) {
        $script:currentProc = ""
        $script:windowProc = ""
        Hide-TrackedIsland
        return
    }

    $script:currentProc = $d.Proc
    $script:windowProc = $d.WindowProc
    $btnHideApp.ToolTip = "隐藏 $($script:windowProc) 的所有窗口，在面板「灵动岛设置」中恢复"
    $info = $d.Info
    $conns = if ($info) { $info.active_connections } else { 0 }

    $expAppName.Text = $d.Display
    $expProcMeta.Text = "$($d.Proc) · $conns 条活跃连接"
    if ($script:controllerReady -and -not $script:routingReady) {
        $expProcMeta.Text = "$conns 条连接 · 可预选，启用后应用"
    }

    $style = Get-RouteBrushes $d.Color
    $expDot.Fill = $style.Dot
    $peekAccentBar.Background = $style.Dot
    $expStatusText.Text = $d.Status
    $expStatusText.Foreground = $style.Text
    $expStatusText.ToolTip = $null
    $expGeoText.Text = ""
    $expEnvText.Text = ""
    $expEnvBadge.Visibility = "Collapsed"

    $fallback = $script:fallbackNode
    $fixed = $d.BoundNode
    $placeholder = "未设置"
    if (-not $script:controllerReady) {
        $fallback = $fixed = $null
        $placeholder = "未连接"
    } elseif ($script:appsFailed -or $d.Status -in "应用中…","保存中…","已下发","待应用","待启用","已取消预选") {
        $fixed = $null
        $placeholder = $d.Status
    } elseif (-not $script:routingReady -and ($fixed -or $info.configured_route.kind -eq "direct")) {
        $fixed = $null
        $placeholder = "未启用"
    } elseif ($info.configured_route.kind -eq "direct") {
        $fixed = "DIRECT"
    }
    $noFallback = if ($script:controllerReady) { "无法确认" } else { "未连接" }
    Set-ExitRow $expIpText "兜底 IP" $fallback $noFallback
    Set-ExitRow $expFixedIpText "固定 IP" $fixed $placeholder

    $outbound = if (-not $script:controllerReady) { "未连接" }
                elseif ($script:appsFailed) { "读取失败" }
                elseif (-not $d.Observed.Count) { "暂无外网连接" }
                else {
                    ($d.Observed | ForEach-Object {
                        if ($_ -eq "DIRECT") { "直连" } elseif ($_ -eq "UNKNOWN") { "未知" } else { $_ }
                    }) -join " / "
                }
    $expActualText.Text = "实际出口：" + $outbound
    $expActualText.ToolTip = $expActualText.Text
    $expActualText.Foreground = $style.Text

    # Location and risk always belong to the single observed outbound.
    $active = if ($d.Actual -and $script:controllerReady) { $script:exits[$d.Actual] }
    if ($script:receipt -and $script:receipt.proc -eq $d.Proc -and $d.Status -eq $script:receipt.status) {
        $expGeoText.Text = $script:receipt.reason
        $expStatusText.ToolTip = $script:receipt.reason
    } elseif (-not $script:controllerReady) {
        $expGeoText.Text = "请在面板检查客户端连接"
    } elseif ($info.draft_route -or $info.pending_apply) {
        $expGeoText.Text = "已保存，待面板应用后验证"
    } elseif ($d.Color -eq "red") {
        $expected = if ($fixed) { $fixed } else { $fallback }
        $expGeoText.Text = "预期出口：" + $(if ($expected -eq "DIRECT") { "直连" } elseif ($expected) { $expected } else { "跟随默认" })
    } elseif ($d.Status -eq "待验证") {
        $expGeoText.Text = if ($d.Actual -and $d.Actual -ne "UNKNOWN") { "出口相同，尚未确认命中固定规则" } else { "等待外网连接验证分流" }
    } elseif ($active.ip) {
        $expGeoText.Text = (@($active.country, $active.region, $active.city, $active.isp) | Where-Object { $_ }) -join " · "
        $expEnvText.Text = "风险 $($active.fraudScore) · $($active.envLabel)"
        $expEnvText.Foreground = if ($active.envLevel -eq "clean") { $script:tGreen } elseif ($active.envLevel -eq "datacenter") { $script:tAmber } else { $script:tRed }
        $expEnvBadge.Visibility = "Visible"
    } elseif ($d.Actual -eq "DIRECT") {
        $expGeoText.Text = "当前外网连接走直连"
    } elseif ($active.error) {
        $expGeoText.Text = "IP 探测失败，稍后自动重试"
    } elseif ($fallback) {
        $expGeoText.Text = "兜底节点：" + $fallback
    }
    $expGeoText.ToolTip = $expGeoText.Text
    if ((Get-Date) -ge $script:toastUntil) {
        $compactAppText.Text = $d.Display
        $compactDot.Fill = $style.Dot
        $compactRouteText.Text = $d.Label
        $compactRouteText.Foreground = $style.Text
        $compactRightHint.Text = if ($d.Color -eq "red") { "!" } elseif ($active.countryCode) { $active.countryCode } else { "" }
    }

    if (-not $nodeCombo.IsDropDownOpen -and -not $script:postTask -and $d.Status -ne "已下发") {
        $script:suppressCombo = $true
        $selection = if ($info.draft_route) { $info.draft_route.name } else { $d.BoundNode }
        if ($selection) {
            $idx = $nodeCombo.Items.IndexOf($selection)
            $nodeCombo.SelectedIndex = if ($idx -gt 0) { $idx } else { 0 }
        } else { $nodeCombo.SelectedIndex = 0 }
        $script:suppressCombo = $false
    }
}

$dataTimer = New-Object System.Windows.Threading.DispatcherTimer
$dataTimer.Interval = [TimeSpan]::FromSeconds(2)
$dataTimer.Add_Tick({
    $script:pidNameCache.Clear()
    Start-BackendPoll
})
$dataTimer.Start()

$posTimer = New-Object System.Windows.Threading.DispatcherTimer
$posTimer.Interval = [TimeSpan]::FromMilliseconds(16)
$posTimer.Add_Tick({
    try {
        Harvest-AsyncTasks
        if (-not $script:visibilityLoaded -or $script:isDragging -or $script:ownHwnd -eq [IntPtr]::Zero) { return }
        if (-not $script:hudEnabled) {
            if ($script:miniPool.Count -gt 0) { Clear-AllMiniPills }
            Hide-TrackedIsland
            return
        }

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
            if ($nodeCombo.IsDropDownOpen) {
                $fgPid = [uint32]0
                [void][RouteHudIslandWin32]::GetWindowThreadProcessId($fg, [ref]$fgPid)
                if ($fgPid -eq $PID) { return }
            }
            if ([RouteHudIslandWin32]::IsIconic($fg)) {
                if (-not $script:isHiddenByWin) { $script:isHiddenByWin = $true; Update-OpacityAndModeText }
                return
            }

            if ($fg -ne $script:trackedHwnd) {
                if ($nodeCombo.IsDropDownOpen) { $nodeCombo.IsDropDownOpen = $false }
                $sb = New-Object System.Text.StringBuilder 128
                [void][RouteHudIslandWin32]::GetClassName($fg, $sb, 128)
                if ($ignoreClasses -contains $sb.ToString()) {
                    if (-not $script:isHiddenByWin) { $script:isHiddenByWin = $true; Update-OpacityAndModeText }
                    return
                }
                $script:trackedHwnd = $fg
                $script:toastUntil = [DateTime]::MinValue
                $script:windowProc = ""
                $script:currentProc = ""
                Update-ContentForHwnd $fg
            }

            if (-not $script:windowProc -or $script:hiddenApps.ContainsKey($script:windowProc)) {
                Hide-TrackedIsland
                return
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
