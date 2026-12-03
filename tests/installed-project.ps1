# Drive the installed application's normal UI and native Save dialog.
using namespace System.Windows.Automation
param(
  [Parameter(Mandatory)][string]$Executable,
  [Parameter(Mandatory)][ValidateSet('Seed', 'Verify')][string]$Mode,
  [Parameter(Mandatory)][string]$ExportPath
)
$ErrorActionPreference = 'Stop'
if (!$env:SUSPENSION_LAB_DATA_DIR -and $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use a fresh test profile or a disposable hosted Windows runner.'
}
if (!(Split-Path -IsAbsolute $ExportPath) -or (Test-Path -LiteralPath $ExportPath)) {
  throw 'Provide a new absolute project export path.'
}
Add-Type -AssemblyName UIAutomationClient
# The common Save dialog may expose its Win32 edit and button without UIA patterns.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ProjectSaveDialog {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr capacity, System.Text.StringBuilder text);
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@

function Wait-For([string]$Label, [scriptblock]$Read) {
  $deadline = [datetime]::UtcNow.AddSeconds(60)
  do {
    if ($app.HasExited) { throw "Application exited while waiting for $Label." }
    try { $result = & $Read; if ($result) { return $result } }
    catch [ElementNotAvailableException] { }
    Start-Sleep -Milliseconds 150
  } while ([datetime]::UtcNow -lt $deadline)
  throw "Timed out waiting for $Label."
}
function Find-Element($Parent, $Property, $Value) {
  $Parent.FindFirst([TreeScope]::Descendants, [PropertyCondition]::new($Property, $Value))
}
function Control([string]$Id) {
  Wait-For $Id { Find-Element $window ([AutomationElement]::AutomationIdProperty) $Id }
}
function Click-Control([string]$Id) {
  $element = Wait-For "$Id enabled" {
    $item = Find-Element $window ([AutomationElement]::AutomationIdProperty) $Id
    if ($item -and $item.Current.IsEnabled) { $item }
  }
  $pattern = $null
  if ($element.TryGetCurrentPattern([InvokePattern]::Pattern, [ref]$pattern)) {
    $pattern.Invoke()
  } else {
    $element.GetCurrentPattern([TogglePattern]::Pattern).Toggle()
  }
}
function Read-Times {
  $output = Control 'timeline-time'
  $text = $output.FindFirst([TreeScope]::Descendants, [PropertyCondition]::new(
    [AutomationElement]::ControlTypeProperty, [ControlType]::Text))
  if ($text -and $text.Current.Name -match '^([\d.]+) s / ([\d.]+) s$') {
    [pscustomobject]@{ Selected = [double]::Parse($Matches[1], [cultureinfo]::InvariantCulture)
      Latest = [double]::Parse($Matches[2], [cultureinfo]::InvariantCulture) }
  }
}

$start = [Diagnostics.ProcessStartInfo]::new($Executable, '--force-renderer-accessibility')
$fixture = 'suspension-upgrade-check'
$defaultExport = Join-Path ([Environment]::GetFolderPath('MyDocuments')) "$fixture.suspension.json"
if (Test-Path -LiteralPath $defaultExport) { throw 'The test export already exists.' }
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$app = [Diagnostics.Process]::Start($start)
$completed = $false
try {
  $window = Wait-For 'application window' {
    $app.Refresh()
    if ($app.MainWindowHandle -ne 0) { [AutomationElement]::FromHandle($app.MainWindowHandle) }
  }
  if ($Mode -eq 'Seed') {
    Write-Output 'Recording a non-default spring setting and two A/B experiments.'
    (Control 'project-name').GetCurrentPattern([ValuePattern]::Pattern).SetValue($fixture)
    $spring = (Control 'spring-rate').GetCurrentPattern([RangeValuePattern]::Pattern)
    $spring.SetValue(45000)
    Click-Control 'run-consumer-guide-btn'
    $null = Wait-For 'saved A/B comparison' {
      Find-Element $window ([AutomationElement]::NameProperty) 'A · 작은 리바운드 감쇠'
    }
  }
  $null = Wait-For 'persisted fixture name' {
    (Control 'project-name').GetCurrentPattern([ValuePattern]::Pattern).Current.Value -eq $fixture
  }
  Write-Output "Exporting $Mode data through the installed application."
  Click-Control 'save-project-btn'
  $dialog = Wait-For 'native Save dialog' {
    $title = [PropertyCondition]::new([AutomationElement]::NameProperty, '서스펜션 프로젝트 저장')
    $window.FindFirst([TreeScope]::Descendants, $title)
  }
  $field = Wait-For 'file name edit box' {
    $hostControl = Find-Element $dialog ([AutomationElement]::AutomationIdProperty) 'FileNameControlHost'
    if ($hostControl) { Find-Element $hostControl ([AutomationElement]::ClassNameProperty) 'Edit' }
  }
  $fileName = [Text.StringBuilder]::new(260)
  $null = [ProjectSaveDialog]::SendMessage($field.Current.NativeWindowHandle, 0x000D, $fileName.Capacity, $fileName)
  if ($fileName.ToString() -notin @("$fixture.suspension", "$fixture.suspension.json")) {
    throw "Unexpected default export name: $fileName"
  }
  $save = Wait-For 'Save button' { $dialog.FindFirst([TreeScope]::Descendants, [AndCondition]::new(
    [PropertyCondition]::new([AutomationElement]::AutomationIdProperty, '1'),
    [PropertyCondition]::new([AutomationElement]::ClassNameProperty, 'Button'))) }
  if (![ProjectSaveDialog]::PostMessage($save.Current.NativeWindowHandle, 0x00F5, 0, 0)) {
    throw 'Could not activate the native Save button.'
  }
  $null = Wait-For 'completed project export' { Test-Path -LiteralPath $defaultExport -PathType Leaf }
  Move-Item -LiteralPath $defaultExport -Destination $ExportPath

  if ($Mode -eq 'Verify') {
    Click-Control 'single-event-btn'
    $peak = Wait-For 'peak travel marker in the completed trial' {
      if ((Control 'run-btn').Current.Name -eq '시뮬레이션 시작') {
        $events = Find-Element $window ([AutomationElement]::AutomationIdProperty) 'timeline-events'
        if ($events) {
          $events.FindAll([TreeScope]::Descendants, [PropertyCondition]::new(
            [AutomationElement]::ControlTypeProperty, [ControlType]::Button)) |
            Where-Object { $_.Current.Name -like '최대 이동량*' } | Select-Object -First 1
        }
      }
    }
    $peak.GetCurrentPattern([InvokePattern]::Pattern).Invoke()
    $seek = Wait-For 'historical sample' {
      $times = Read-Times
      if ($times.Selected -gt 0 -and $times.Selected -lt $times.Latest) { $times }
    }
    Click-Control 'timeline-play'
    $null = Wait-For 'replay reaching the captured endpoint' {
      $times = Read-Times
      $times.Latest -eq $seek.Latest -and $times.Selected -eq $seek.Latest -and !(Control 'timeline-now').Current.IsEnabled
    }
    Write-Output "Installed offline replay: selected $($seek.Selected) s, returned to $($seek.Latest) s."
  }
  $completed = $true
} finally {
  if (!$app.HasExited) {
    $null = $app.CloseMainWindow()
    if (!$app.WaitForExit(10000)) {
      $app.Kill()
      if ($completed) { throw 'Installed application failed to close gracefully.' }
    }
  }
}
