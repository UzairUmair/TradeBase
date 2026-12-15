[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Config,
  [ValidateSet('backup','restore','status','schedule','credentials')][string]$Mode = 'backup',
  [ValidateSet('both','database','storage')][string]$Credential = 'both',
  [string]$BackupId,
  [string]$Identity
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$configPath = (Resolve-Path -LiteralPath $Config).Path
function Assert-PrivatePath([string]$Path) {
  $absolute = (Resolve-Path -LiteralPath $Path).Path
  $relative = [IO.Path]::GetRelativePath($repoRoot, $absolute)
  if ($relative -eq '.' -or (!$relative.StartsWith('..\') -and !$relative.StartsWith('../') -and ![IO.Path]::IsPathRooted($relative))) {
    throw 'Operator backup configuration and credentials must be outside the repository.'
  }
  return $absolute
}

$null = Assert-PrivatePath $configPath
$settings = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$rootPath = Assert-PrivatePath $settings.backupRoot
$allowedOwners = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
function Assert-PrivateAcl([string]$Path) {
  $acl = Get-Acl -LiteralPath $Path
  if ($acl.Access | Where-Object {
    $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowedOwners
  }) { throw 'Restrict backup and credential access to the scheduled Windows identity and SYSTEM.' }
}
Assert-PrivateAcl $rootPath
Assert-PrivateAcl $configPath

if ($Mode -eq 'credentials') {
  if ([Console]::IsInputRedirected) { throw 'Enter credentials from an interactive PowerShell terminal.' }
  function Save-ProtectedSecret([string]$Path, [string]$Prompt) {
    $parent = Assert-PrivatePath (Split-Path -LiteralPath $Path)
    Assert-PrivateAcl $parent
    $destination = Join-Path $parent ([IO.Path]::GetFileName($Path))
    if (Test-Path -LiteralPath $destination) { Assert-PrivateAcl (Assert-PrivatePath $destination) }
    $secret = Read-Host $Prompt -AsSecureString
    if (!$secret.Length) { throw 'A credential is required.' }
    $pending = Join-Path $parent ('.credential-' + [guid]::NewGuid() + '.xml')
    try {
      $secret | Export-Clixml -LiteralPath $pending
      Assert-PrivateAcl $pending
      [IO.File]::Move($pending, $destination, $true)
    } finally {
      $secret.Dispose()
      Remove-Item -LiteralPath $pending -ErrorAction SilentlyContinue
    }
  }
  if ($Credential -in 'both','database') {
    Save-ProtectedSecret $settings.databasePasswordFile 'Supabase database password'
  }
  if ($Credential -in 'both','storage') {
    Save-ProtectedSecret $settings.storageKeyFile 'Supabase Storage service-role credential'
  }
  return
}

if ($Mode -eq 'schedule') {
  Assert-PrivateAcl (Assert-PrivatePath $settings.databasePasswordFile)
  Assert-PrivateAcl (Assert-PrivatePath $settings.storageKeyFile)
  $taskName = 'TradeBase Free Plan Backup'
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { throw 'The TradeBase backup task already exists. Review its settings before replacing it.' }
  $powershellPath = (Get-Process -Id $PID).Path
  $escape = { param($value) [Security.SecurityElement]::Escape($value) }
  $arguments = & $escape "-NoProfile -NonInteractive -File `"$PSCommandPath`" -Config `"$configPath`" -Mode backup"
  $command = & $escape $powershellPath
  $sid = $allowedOwners[0]
  $karachiNow = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(5))
  $boundary = $karachiNow.Date.AddDays(1).AddHours(2).ToString('yyyy-MM-ddTHH:mm:ss') + '+05:00'
  $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Export encrypted TradeBase recovery points at 02:00 Asia/Karachi.</Description></RegistrationInfo>
  <Triggers><CalendarTrigger><StartBoundary>$boundary</StartBoundary><Enabled>true</Enabled>
    <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>
  <Principals><Principal id="Owner"><UserId>$sid</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><StartWhenAvailable>true</StartWhenAvailable>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT2H</ExecutionTimeLimit></Settings>
  <Actions Context="Owner"><Exec><Command>$command</Command><Arguments>$arguments</Arguments></Exec></Actions>
</Task>
"@
  Register-ScheduledTask -TaskName $taskName -Xml $xml | Out-Null
  $task = Get-ScheduledTask -TaskName $taskName
  [pscustomobject]@{ Name = $task.TaskName; State = $task.State; StartBoundary = $task.Triggers[0].StartBoundary }
  return
}

function Read-ProtectedSecret([string]$Path) {
  $safe = Assert-PrivatePath $Path
  Assert-PrivateAcl $safe
  $secret = Import-Clixml -LiteralPath $safe
  if ($secret -isnot [Security.SecureString]) { throw 'Expected an owner-encrypted SecureString export.' }
  return [Net.NetworkCredential]::new('', $secret).Password
}

if ($Mode -eq 'backup') {
  $env:PGHOST = $settings.databaseHost
  $env:PGPORT = [string]$settings.databasePort
  $env:PGDATABASE = 'postgres'
  $env:PGUSER = $settings.databaseUser
  $env:PGSSLMODE = 'verify-full'
  if ($settings.databaseRootCertificate) {
    $env:PGSSLROOTCERT = (Resolve-Path -LiteralPath $settings.databaseRootCertificate).Path
  }
}
$env:TRADEBASE_BACKUP_ROOT = $rootPath
$env:TRADEBASE_BACKUP_AGE = $settings.agePath
$env:TRADEBASE_BACKUP_PG_BIN = $settings.pgBin
$env:TRADEBASE_BACKUP_RECIPIENT = $settings.ageRecipient
Remove-Item Env:TRADEBASE_BACKUP_LOCAL_FIXTURE -ErrorAction SilentlyContinue
try {
  if ($Mode -eq 'backup') {
    $env:PGPASSWORD = Read-ProtectedSecret $settings.databasePasswordFile
    $env:TRADEBASE_BACKUP_STORAGE_KEY = Read-ProtectedSecret $settings.storageKeyFile
  }
  $nodeArgs = @((Join-Path $PSScriptRoot 'operator-backup.mjs'), $Mode)
  if ($Mode -eq 'restore') {
    $recoveryIdentity = Assert-PrivatePath $Identity
    Assert-PrivateAcl $recoveryIdentity
    $nodeArgs += @($BackupId, $recoveryIdentity)
  }
  & $settings.nodePath @nodeArgs
  exit $LASTEXITCODE
} finally {
  Remove-Item Env:PGPASSWORD,Env:TRADEBASE_BACKUP_STORAGE_KEY -ErrorAction SilentlyContinue
}
