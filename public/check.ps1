# Schnellanalyse für Windows 10/11 - Alexander Graf IT-Service, alexandergraf.de
#
#   irm https://alexandergraf.de/check.ps1 | iex
#
# Liest nur: ändert keine Einstellung, installiert nichts, schickt keine Daten an
# alexandergraf.de. Ins Netz gehen nur die Update-Abfragen an Microsoft (Windows Update, winget).
# Der Bericht entsteht erst auf Knopfdruck und liegt auf dem Desktop.

& {
$Url = 'https://alexandergraf.de/check.ps1'
if ($GrafCheckUrl) { $Url = $GrafCheckUrl }

# ---------- Start: Adminrechte, Windows PowerShell 5.1, STA ----------
$istAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$passt = $PSVersionTable.PSVersion.Major -eq 5 -and [Threading.Thread]::CurrentThread.GetApartmentState() -eq 'STA'
if (-not ($passt -and ($istAdmin -or $GrafCheckOhneAdmin))) {
    $ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $kern = '$GrafCheckUrl=''{0}''; irm $GrafCheckUrl | iex' -f $Url
    try {
        Start-Process $ps -Verb RunAs -WindowStyle Minimized -ArgumentList "-NoProfile -Command `"$kern`"" -ErrorAction Stop
        Write-Host 'Schnellanalyse startet in einem eigenen Fenster ...'
    } catch {
        Write-Host 'Ohne Administratorrechte: einige Prüfungen entfallen.'
        Start-Process $ps -WindowStyle Minimized -ArgumentList "-NoProfile -Command `"`$GrafCheckOhneAdmin=1; $kern`""
    }
    return
}

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

# ---------- Helfer, die jede Prüfung in ihrem eigenen Runspace bekommt ----------
$Helfer = {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    function Befund($Titel, $Status, $Text, $Aktion, $AktionText = 'Öffnen') {
        [pscustomobject]@{ Art = 'Befund'; Titel = $Titel; Status = $Status; Text = $Text; Aktion = $Aktion; AktionText = $AktionText }
    }
    function Detail($Gruppe, $Name, $Wert) {
        [pscustomobject]@{ Art = 'Detail'; Gruppe = $Gruppe; Name = $Name; Wert = [string]$Wert }
    }
    # Fakt für Einschätzung und Vergleich. Mit $Besser ('mehr' oder 'weniger') erscheint er im Vorher/Nachher.
    function Fakt($Name, $Wert, $Besser = '', $Einheit = '') {
        [pscustomobject]@{ Art = 'Fakt'; Name = $Name; Wert = $Wert; Besser = $Besser; Einheit = $Einheit }
    }
    function GB($Bytes) { '{0:N0} GB' -f ($Bytes / 1GB) }
    function Still([scriptblock]$Was) { try { & $Was } catch { $null } }
    function Aufzaehlung($Liste, $Max = 4) {
        $l = @($Liste | Select-Object -Unique)
        $t = ($l | Select-Object -First $Max) -join ', '
        if ($l.Count -gt $Max) { $t += " und $($l.Count - $Max) weitere" }
        $t
    }
    # Programm mit UTF-8-Ausgabe und Zeitlimit starten
    function Lauf($Datei, $Argumente, $Sekunden, $Kodierung = [Text.Encoding]::UTF8) {
        $i = New-Object Diagnostics.ProcessStartInfo $Datei, $Argumente
        $i.UseShellExecute = $false; $i.CreateNoWindow = $true
        $i.RedirectStandardOutput = $true; $i.StandardOutputEncoding = $Kodierung
        $p = [Diagnostics.Process]::Start($i)
        $aus = $p.StandardOutput.ReadToEndAsync()
        if (-not $p.WaitForExit($Sekunden * 1000)) { Still { $p.Kill() }; throw "$Datei hat nicht rechtzeitig geantwortet" }
        $aus.Result
    }
    function Programmliste {
        $pfade = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
                 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
                 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
        Get-ItemProperty $pfade -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } |
            Sort-Object DisplayName, DisplayVersion -Unique
    }
}

# ---------- Prüfungen ----------
$Abschnitte = 'Festplatte und Speicherplatz', 'Windows und Updates', 'Programme', 'Sicherheit', 'Tempo', 'Stabilität', 'Bildschirm und Einstellungen', 'Browser'
$Pruefungen = @(
@{ Name = 'Gerät'; Abschnitt = 4; Code = {
    $cs = Get-CimInstance Win32_ComputerSystem
    $bios = Get-CimInstance Win32_BIOS
    $cpu = @(Get-CimInstance Win32_Processor)[0]
    $os = Get-CimInstance Win32_OperatingSystem
    $riegel = @(Get-CimInstance Win32_PhysicalMemory)
    $plaetze = (Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
    $ram = ($riegel | Measure-Object Capacity -Sum).Sum
    if (-not $ram) { $ram = $cs.TotalPhysicalMemory }
    $modell = "$($cs.Manufacturer) $($cs.Model)".Trim()
    if ($cs.Manufacturer -eq 'LENOVO' -and $cs.SystemFamily) { $modell = "Lenovo $($cs.SystemFamily) ($($cs.Model))" }
    [pscustomobject]@{ Art = 'Kopf'; Text = "$modell  ·  $($cpu.Name.Trim())  ·  $(GB $ram) RAM" }
    Detail 'Gerät' 'Modell' $modell
    Detail 'Gerät' 'Rechnername' $env:COMPUTERNAME
    Detail 'Gerät' 'Seriennummer' $bios.SerialNumber
    Detail 'Gerät' 'BIOS' ('{0} vom {1:dd.MM.yyyy}' -f $bios.SMBIOSBIOSVersion, $bios.ReleaseDate)
    Detail 'Gerät' 'Prozessor' "$($cpu.Name.Trim()), $($cpu.NumberOfCores) Kerne"
    Detail 'Gerät' 'Arbeitsspeicher' "$(GB $ram), $($riegel.Count) von $plaetze Steckplätzen belegt"
    foreach ($g in Get-CimInstance Win32_VideoController) { Detail 'Gerät' 'Grafik' "$($g.Name), Treiber $($g.DriverVersion)" }

    $belegt = [math]::Round(100 * (1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize))
    $gb = $ram / 1GB
    Fakt 'VM' ("$($cs.Manufacturer) $($cs.Model)" -match 'QEMU|VMware|VirtualBox|Virtual Machine|KVM|Xen|Parallels')
    Fakt 'Cpu' $cpu.Name.Trim()
    Fakt 'RamGB' $gb
    Fakt 'RamBelegt' $belegt
    Fakt 'Slots' $plaetze
    Fakt 'SlotsBelegt' $riegel.Count
    if ($gb -lt 7.5) { Befund 'Arbeitsspeicher' 'kritisch' "Nur $(GB $ram) eingebaut, davon sind $belegt % belegt. Das ist für Windows 11 mit Browser zu knapp und bremst spürbar." }
    elseif ($belegt -ge 80) { Befund 'Arbeitsspeicher' 'pruefen' "$(GB $ram) eingebaut, davon sind schon $belegt % belegt." 'taskmgr.exe' 'Task-Manager' }
    else { Befund 'Arbeitsspeicher' 'ok' "$(GB $ram) eingebaut, davon sind $belegt % belegt." }

    # Ein Akku mit Kapazität steht nur im Bericht von powercfg zuverlässig
    if (Get-CimInstance Win32_Battery) {
        $xml = Join-Path $env:TEMP "graf-akku-$PID.xml"
        try {
            $null = Lauf 'powercfg.exe' "/batteryreport /xml /output `"$xml`"" 30
            $b = @(([xml](Get-Content $xml -Raw)).BatteryReport.Batteries.Battery)[0]
        } finally { Remove-Item $xml -ErrorAction SilentlyContinue }
        if ([double]$b.DesignCapacity -gt 0) {
            $p = [math]::Min(100, [math]::Round(100 * [double]$b.FullChargeCapacity / [double]$b.DesignCapacity))
            Fakt 'Akku' $p
            Detail 'Gerät' 'Akku' "$p % der ursprünglichen Kapazität, $($b.CycleCount) Ladezyklen"
            if ($p -lt 50) { Befund 'Akku' 'kritisch' "Der Akku schafft nur noch $p % seiner ursprünglichen Kapazität. Ein Tausch ist fällig." }
            elseif ($p -lt 70) { Befund 'Akku' 'pruefen' "Der Akku schafft noch $p % seiner ursprünglichen Kapazität. Ein Tausch lohnt sich, wenn das Gerät sonst gut ist." }
            else { Befund 'Akku' 'ok' "Der Akku hat noch $p % seiner ursprünglichen Kapazität." }
        }
    }
} }
@{ Name = 'Festplatten'; Abschnitt = 0; Code = {
    foreach ($v in Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object Size) {
        $frei = [math]::Round(100 * $v.FreeSpace / $v.Size)
        Detail 'Laufwerke' $v.DeviceID "$(GB $v.FreeSpace) frei von $(GB $v.Size) ($frei %)"
        $text = "$(GB $v.FreeSpace) von $(GB $v.Size) sind frei ($frei %)."
        $system = $v.DeviceID -eq $env:SystemDrive
        if ($system) { Fakt 'Freier Platz auf C:' ([math]::Round($v.FreeSpace / 1GB, 1)) 'mehr' 'GB' }
        if ($system -and ($frei -lt 8 -or $v.FreeSpace -lt 12GB)) { Befund "Platz auf $($v.DeviceID)" 'kritisch' "$text Windows braucht Luft für Updates und wird sonst langsam oder instabil." 'ms-settings:storagesense' 'Speicher ansehen' }
        elseif ($frei -lt 15) { Befund "Platz auf $($v.DeviceID)" 'pruefen' "$text Hier sollte aufgeräumt werden, bevor es eng wird." 'ms-settings:storagesense' 'Speicher ansehen' }
        else { Befund "Platz auf $($v.DeviceID)" 'ok' $text }
    }
    $systemNr = Still { (Get-Partition -DriveLetter $env:SystemDrive[0]).DiskNumber }
    foreach ($d in Get-PhysicalDisk | Where-Object BusType -ne 'USB') {
        $z = Still { $d | Get-StorageReliabilityCounter }
        $typ = switch ([string]$d.MediaType) { 'SSD' { 'SSD' } 'HDD' { 'Magnetfestplatte' } default { 'Laufwerk' } }
        $werte = @("$typ, $($d.BusType), $(GB $d.Size), Status $($d.HealthStatus)")
        if ($z.Wear) { $werte += "Verschleiß $($z.Wear) %" }
        if ($z.Temperature) { $werte += "$($z.Temperature) °C" }
        if ($z.PowerOnHours) { $werte += "$($z.PowerOnHours) Betriebsstunden" }
        if ($z.ReadErrorsUncorrected) { $werte += "$($z.ReadErrorsUncorrected) nicht korrigierte Lesefehler" }
        Detail 'Laufwerke' $d.FriendlyName ($werte -join ', ')
        $titel = "Zustand: $($d.FriendlyName)"
        if ([string]$d.HealthStatus -ne 'Healthy' -or $z.Wear -ge 90 -or $z.ReadErrorsUncorrected -gt 0) {
            Fakt 'DiskKrank' $true
            Befund $titel 'kritisch' 'Das Laufwerk meldet Probleme. Bitte zuerst die Daten sichern, dann über einen Tausch sprechen.'
        } elseif ($typ -eq 'Magnetfestplatte' -and [string]$d.DeviceId -eq [string]$systemNr) {
            Fakt 'Hdd' $true
            Befund $titel 'pruefen' 'Windows läuft auf einer alten Magnetfestplatte. Der Wechsel auf eine SSD bringt mehr Tempo als jede andere Maßnahme.'
        } elseif ($z.Wear -ge 70) {
            Befund $titel 'pruefen' "Die SSD hat $($z.Wear) % ihrer vorgesehenen Lebensdauer verbraucht."
        } else {
            $extra = if ($z.Wear) { " Verschleiß: $($z.Wear) %." } else { '' }
            Befund $titel 'ok' "$typ mit $(GB $d.Size), meldet keine Fehler.$extra"
        }
    }
} }
@{ Name = 'Größte Ordner'; Abschnitt = 0; Code = {
    $sd = "$env:SystemDrive\"
    $ziele = @(Get-ChildItem $env:USERPROFILE -Directory -Force -ErrorAction SilentlyContinue | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.Name -like 'OneDrive*' } | ForEach-Object FullName)
    $ziele += @(Get-ChildItem "$($sd)Users" -Directory -ErrorAction SilentlyContinue | Where-Object FullName -ne $env:USERPROFILE | ForEach-Object FullName)
    $ziele += @(Get-ChildItem $sd -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin 'Users', 'System Volume Information' -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | ForEach-Object FullName)
    $ende = (Get-Date).AddSeconds(90)
    foreach ($z in $ziele) {
        if ((Get-Date) -gt $ende) { break }
        # robocopy /L zählt nur. /XA:O lässt Dateien weg, die nur in der Cloud liegen.
        $aus = Still { Lauf 'robocopy.exe' "`"$z`" `"$($sd)graf-gibt-es-nicht`" /L /E /XJ /XA:O /R:0 /W:0 /BYTES /NFL /NDL /NJH /NP" 45 }
        $zeilen = @([regex]::Matches("$aus", '(?m)^\s*[^\s:]+\.?\s*:\s+(\d+)\s+(\d+)\s+\d+\s+\d+\s+\d+\s+\d+'))
        if ($zeilen.Count -ge 3) { [pscustomobject]@{ Art = 'Ordner'; Pfad = $(if ($z -eq $env:SystemRoot) { "$z (grob, zählt manches doppelt)" } else { $z }); Bytes = [double]$zeilen[2].Groups[2].Value } }
    }
    Get-ChildItem $sd -File -Force -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ Art = 'Ordner'; Pfad = $_.FullName; Bytes = [double]$_.Length } }
} }
@{ Name = 'Windows-Version'; Abschnitt = 1; Code = {
    $os = Get-CimInstance Win32_OperatingSystem
    $r = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $build = [int]$r.CurrentBuildNumber
    $firma = $r.EditionID -match 'Enterprise|Education'
    Fakt 'Build' $build
    if ($build -lt 22000) {
        $tpm = Still { Get-CimInstance -Namespace root/cimv2/Security/MicrosoftTpm -ClassName Win32_Tpm }
        Fakt 'Tpm' ([bool]("$($tpm.SpecVersion)" -match '^2'))
    }
    $name = "$($os.Caption -replace '^Microsoft ', '') $($r.DisplayVersion)"
    Detail 'Windows' 'Version' "$name, Build $build.$($r.UBR)"
    Detail 'Windows' 'Installiert am' ('{0:dd.MM.yyyy}' -f $os.InstallDate)
    Detail 'Windows' 'Letzter Neustart' ('{0:dd.MM.yyyy HH:mm}' -f $os.LastBootUpTime)
    # Supportende laut Microsoft Lifecycle: Home/Pro, Enterprise/Education
    $enden = @{ 22000 = '2023-10-10', '2024-10-08'; 22621 = '2024-10-08', '2025-10-14'; 22631 = '2025-11-11', '2026-11-10'
                26100 = '2026-10-13', '2027-10-12'; 26200 = '2027-10-12', '2028-10-10'
                26300 = '2028-10-10', '2029-10-09'; 28000 = '2028-03-14', '2029-03-13' }
    if ($r.EditionID -match 'EnterpriseS') { Befund 'Windows-Version' 'info' "$name (Langzeitversion mit eigenem Supportende)." }
    # ESU für Privatgeräte: nur 22H2, microsoft.com/windows/extended-security-updates (Stand 23.12.2026)
    elseif ($build -eq 19045 -and (Get-Date) -lt [datetime]'2027-10-13') { Befund 'Windows-Version' 'pruefen' "${name}: Der normale Support ist beendet. Sicherheitsupdates gibt es privat nur noch mit Anmeldung zum ESU-Programm, längstens bis 12.10.2027." 'ms-settings:windowsupdate' 'Windows Update' }
    elseif ($build -lt 22000) { Befund 'Windows-Version' 'kritisch' "$name ist veraltet. Privatgeräte bekommen dafür keine Sicherheitsupdates mehr." 'ms-settings:windowsupdate' 'Windows Update' }
    elseif ($enden[$build]) {
        $bis = [datetime]$enden[$build][[int]$firma]
        if ($bis -lt (Get-Date)) { Befund 'Windows-Version' 'kritisch' ("$name bekommt seit dem {0:dd.MM.yyyy} keine Sicherheitsupdates mehr. Das Update auf die aktuelle Version ist kostenlos." -f $bis) 'ms-settings:windowsupdate' 'Windows Update' }
        else { Befund 'Windows-Version' 'ok' ("$name, Sicherheitsupdates bis {0:dd.MM.yyyy}." -f $bis) }
    } else { Befund 'Windows-Version' 'ok' "$name (Build $build)." }

    $tage = [math]::Floor(((Get-Date) - $os.LastBootUpTime).TotalDays)
    if ($tage -ge 14) { Befund 'Letzter Neustart' 'pruefen' "Der Rechner wurde seit $tage Tagen nicht richtig neu gestartet. Herunterfahren oder Zuklappen zählt wegen des Schnellstarts nicht." }
    else { Befund 'Letzter Neustart' 'ok' ('Zuletzt neu gestartet am {0:dd.MM.yyyy}.' -f $os.LastBootUpTime) }
    if ((Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')) {
        Befund 'Ausstehender Neustart' 'pruefen' 'Windows wartet auf einen Neustart, um Updates fertig einzurichten.' 'ms-settings:windowsupdate' 'Windows Update'
    }
} }
@{ Name = 'Letzte Updates'; Abschnitt = 1; Code = {
    $such = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
    $n = $such.GetTotalHistoryCount()
    $alle = @(if ($n) { $such.QueryHistory(0, [math]::Min($n, 200)) | Where-Object { $_.Operation -eq 1 -and $_.Title } })
    $gut = @($alle | Where-Object { $_.ResultCode -eq 2 -and $_.Title -notmatch 'Defender|Security Intelligence|Sicherheitsintelligenz' })
    $datum = if ($gut) { $gut[0].Date } else { (Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn | Select-Object -Last 1).InstalledOn }
    $gut | Select-Object -First 8 | ForEach-Object { Detail 'Letzte Updates' ('{0:dd.MM.yyyy}' -f $_.Date) $_.Title }
    if (-not $datum) { Befund 'Letztes Update' 'pruefen' 'Windows kennt kein installiertes Update.' 'ms-settings:windowsupdate-history' 'Verlauf' }
    else {
        $tage = [math]::Floor(((Get-Date) - $datum).TotalDays)
        $text = 'Zuletzt wurde am {0:dd.MM.yyyy} ein Update installiert.' -f $datum
        if ($tage -gt 90) { Befund 'Letztes Update' 'kritisch' "$text Das ist $tage Tage her, normal ist mindestens eines im Monat." 'ms-settings:windowsupdate-history' 'Verlauf' }
        elseif ($tage -gt 45) { Befund 'Letztes Update' 'pruefen' "$text Das ist $tage Tage her, normal ist mindestens eines im Monat." 'ms-settings:windowsupdate-history' 'Verlauf' }
        else { Befund 'Letztes Update' 'ok' $text }
    }
    $fehl = @($alle | Where-Object { $_.ResultCode -in 4, 5 -and $_.Date -gt (Get-Date).AddDays(-60) } | Where-Object { $_.Title -notin $gut.Title } | ForEach-Object Title | Select-Object -Unique)
    if ($fehl) {
        Befund 'Fehlgeschlagene Updates' 'pruefen' "In den letzten 60 Tagen gescheitert und nicht nachgeholt: $(Aufzaehlung $fehl 2)" 'ms-settings:windowsupdate-history' 'Verlauf'
    }
} }
@{ Name = 'Ausstehende Updates'; Abschnitt = 1; Code = {
    $such = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
    $offen = @($such.Search("IsInstalled=0 and IsHidden=0 and Type='Software'").Updates | Where-Object { -not $_.BrowseOnly } | ForEach-Object Title)
    $offen | ForEach-Object { Detail 'Ausstehende Updates' 'Windows' $_ }
    # Virensignaturen kommen mehrmals täglich, ein offenes Paket ist kein Mangel
    $offen = @($offen | Where-Object { $_ -notmatch 'KB2267602|Security Intelligence|Sicherheitsintelligenz' })
    Fakt 'Offene Windows-Updates' $offen.Count 'weniger'
    if ($offen) { Befund 'Ausstehende Windows-Updates' 'pruefen' "$($offen.Count) offen: $(Aufzaehlung $offen 2)" 'ms-settings:windowsupdate' 'Windows Update' }
    else { Befund 'Ausstehende Windows-Updates' 'ok' 'Keine, alles ist eingespielt.' }
} }
@{ Name = 'Installierte Programme'; Abschnitt = 2; Code = {
    # Reihenfolge zählt, der erste Treffer gewinnt. Das Komma vor @( hält die Zeilen als eigene Listen zusammen.
    $regeln = @(
        , @('unerwuenscht', 'Vorsicht: unerwünscht', 'Restoro|Reimage|PC Optimizer|Advanced SystemCare|Driver (Booster|Easy|Support|Updater)|DriverUpdate|Registry (Cleaner|Mechanic|Reviver)|RegClean|Segurazo|SAntivirus|ByteFence|OneLaunch|Wave Browser|Shift Browser|WebCompanion|Web Companion|PC App Store|Toolbar|MyCleanPC|MacKeeper|SpeedUpMyPC|TuneUp|WinZip Driver|Slimware|Outbyte|Fortect|Auslogics|Ashampoo WinOptimizer|PC (Cleaner|HelpSoft|Accelerate)|WebAdvisor|Total ?AV|Scanguard|PC Protect')
        , @('fernwartung', 'Fernwartung', 'AnyDesk|TeamViewer|UltraViewer|ScreenConnect|ConnectWise Control|Supremo|LogMeIn|GoToAssist|Splashtop|Zoho Assist|AweSun|RemotePC|DWAgent|Iperius Remote|HopToDesk')
        , @('alt', 'ohne Support', '^Microsoft Office (?!.*(MUI|Proof|Language|Shared|Click-to-Run)).*\b(2007|2010|2013|2016|2019|2021)\b|Adobe Flash|Adobe Shockwave|Microsoft Silverlight|QuickTime|Adobe Acrobat (Reader )?(X|XI|9|2015|2017)\b|Java(\(TM\))? [67] |^Skype|Windows Live')
    )
    $liste = foreach ($p in Programmliste) {
        $art = ''; $wertung = ''
        foreach ($r in $regeln) { if ($p.DisplayName -match $r[2]) { $art = $r[0]; $wertung = $r[1]; break } }
        $d = Still { [datetime]::ParseExact([string]$p.InstallDate, 'yyyyMMdd', $null) }
        [pscustomobject]@{ Art = 'Programm'; Klasse = $art; Name = $p.DisplayName; Version = [string]$p.DisplayVersion; Hersteller = [string]$p.Publisher
            Datum = $d; Installiert = $(if ($d) { $d.ToString('dd.MM.yyyy') } else { '' })
            MB = $(if ($p.EstimatedSize) { [math]::Round($p.EstimatedSize / 1KB) } else { $null }); Update = ''; Hinweis = $wertung }
    }
    $liste
    $neu = @($liste | Where-Object { $_.Datum -gt (Get-Date).AddDays(-30) })
    $uralt = @($liste | Where-Object { $_.Datum -and $_.Datum -lt (Get-Date).AddYears(-4) })
    Befund 'Überblick' 'info' "$(@($liste).Count) Programme installiert, $($neu.Count) davon in den letzten 30 Tagen neu oder aktualisiert, $($uralt.Count) seit über vier Jahren unverändert." 'ms-settings:appsfeatures' 'Installierte Apps'
    $u = @($liste | Where-Object Klasse -eq 'unerwuenscht' | ForEach-Object Name)
    Fakt 'Installierte Programme' @($liste).Count 'weniger'
    Fakt 'Unerwünschte Programme' $u.Count 'weniger'
    if ($u) { Befund 'Unerwünschte Programme' 'kritisch' "Diese Programme nützen meist nur ihrem Hersteller: $(Aufzaehlung $u)." 'ms-settings:appsfeatures' 'Installierte Apps' }
    else { Befund 'Unerwünschte Programme' 'ok' 'Keine bekannten Schein-Optimierer, Toolbars oder untergeschobenen Browser gefunden.' }
    $a = @($liste | Where-Object Klasse -eq 'alt' | ForEach-Object Name)
    if ($a) { Befund 'Programme ohne Support' 'pruefen' "Bekommen keine Sicherheitsupdates mehr: $(Aufzaehlung $a)." 'ms-settings:appsfeatures' 'Installierte Apps' }
    $f = @($liste | Where-Object Klasse -eq 'fernwartung' | ForEach-Object Name)
    $f += @(Get-Process | Where-Object Name -match '^(AnyDesk|TeamViewer|UltraViewer|ScreenConnect|Supremo|SRServer|QuickSupport)' | ForEach-Object Name)
    if ($f) { Befund 'Fernwartung' 'pruefen' "Gefunden: $(Aufzaehlung $f). Kennen Sie das und nutzen Sie es noch? Betrüger verwenden dieselben Programme." 'ms-settings:appsfeatures' 'Installierte Apps' }
    else { Befund 'Fernwartung' 'ok' 'Keine fremde Fernwartungs-Software gefunden.' }
} }
@{ Name = 'Programm-Updates (winget)'; Abschnitt = 2; Code = {
    $wg = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\winget.exe'
    if (-not (Test-Path $wg)) { Befund 'Programm-Updates' 'unbekannt' 'Der Paketmanager winget fehlt, Programm-Updates lassen sich so nicht prüfen.'; return }
    function Tabelle($Argumente) {
        $z = @((Lauf $wg "$Argumente --accept-source-agreements --disable-interactivity" 80) -split "`r?`n" | ForEach-Object { ($_ -split "`r")[-1] })
        for ($i = 1; $i -lt $z.Count; $i++) {
            if ($z[$i] -notmatch '^-{10,}\s*$') { continue }
            # Spaltenanfänge aus der Kopfzeile, die Überschriften sind je nach Sprache andere
            $sp = @([regex]::Matches($z[$i - 1], '\S+') | ForEach-Object Index)
            if ($sp.Count -lt 5) { continue }
            for ($k = $i + 1; $k -lt $z.Count -and $z[$k].Length -gt $sp[2]; $k++) {
                $l = $z[$k].PadRight($sp[4] + 1)
                $id = $l.Substring($sp[1], $sp[2] - $sp[1]).Trim()
                if (-not $id -or $l[$sp[1] - 1] -ne ' ') { break }
                [pscustomobject]@{ Name = $l.Substring(0, $sp[1]).Trim(); Id = $id; Ist = $l.Substring($sp[2], $sp[3] - $sp[2]).Trim()
                    Neu = $l.Substring($sp[3], $sp[4] - $sp[3]).Trim(); Quelle = $l.Substring($sp[4]).Trim() }
            }
        }
    }
    $kennt = @(Tabelle 'list' | Where-Object Quelle -eq 'winget')
    $kennt | ForEach-Object { [pscustomobject]@{ Art = 'Kennt'; Name = $_.Name } }
    $offen = @(Tabelle 'upgrade --include-unknown' | Where-Object { $_.Quelle -eq 'winget' -and $_.Id -notmatch '\u2026$' })
    foreach ($o in $offen) {
        # Was andere Programme brauchen oder der Hersteller betreut, wird nicht vorausgewählt
        $heikel = "$($o.Name) $($o.Id)" -match 'SQL|ODBC|OLE ?DB|Driver|Treiber|DATEV|Lexware|JTL|Sage|WISO|Elster|Runtime|SDK|Python|Java|JDK|JRE|PostgreSQL|MariaDB'
        [pscustomobject]@{ Art = 'Update'; An = -not $heikel; Name = $o.Name; Id = $o.Id; Ist = $o.Ist; Neu = $o.Neu; Hinweis = $(if ($heikel) { 'erst klären, wer es braucht' } else { '' }) }
    }
    Fakt 'Veraltete Programme' $offen.Count 'weniger'
    $text = "winget kennt $($kennt.Count) der installierten Programme"
    if ($offen) { Befund 'Programm-Updates' 'pruefen' "$text, für $($offen.Count) gibt es eine neuere Version: $(Aufzaehlung $offen.Name)." 'reiter:Updates' 'Vorschläge' }
    else { Befund 'Programm-Updates' 'ok' "$text, alle sind aktuell." 'reiter:Programme' 'Programme' }
} }
@{ Name = 'Virenschutz und Firewall'; Abschnitt = 3; Code = {
    $av = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntivirusProduct)
    $an = @($av | Where-Object { $_.productState -band 0x1000 })
    $av | ForEach-Object { Detail 'Sicherheit' 'Virenschutz' ('{0} ({1}, Status 0x{2:X})' -f $_.displayName, $(if ($_.productState -band 0x1000) { 'aktiv' } else { 'aus' }), $_.productState) }
    $alt = @($an | Where-Object { $_.productState -band 0x10 })
    if (-not $an) { Befund 'Virenschutz' 'kritisch' 'Kein Virenschutz ist aktiv.' 'windowsdefender:' 'Windows-Sicherheit' }
    elseif ($an.Count -gt 1) { Befund 'Virenschutz' 'pruefen' "Mehrere Virenscanner laufen gleichzeitig: $(Aufzaehlung $an.displayName). Sie bremsen und stören sich gegenseitig." 'windowsdefender:' 'Windows-Sicherheit' }
    elseif ($alt) { Befund 'Virenschutz' 'pruefen' "$($an[0].displayName) ist aktiv, aber nicht auf dem neuesten Stand." 'windowsdefender:' 'Windows-Sicherheit' }
    else { Befund 'Virenschutz' 'ok' "$($an[0].displayName) ist aktiv und aktuell." }
    $aus = @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { [string]$_.Enabled -ne 'True' } | ForEach-Object Name)
    if ($aus) { Befund 'Firewall' 'kritisch' "Die Windows-Firewall ist abgeschaltet für: $($aus -join ', ')." 'windowsdefender://network' 'Firewall' }
    else { Befund 'Firewall' 'ok' 'Die Windows-Firewall ist eingeschaltet.' }
} }
@{ Name = 'Verschlüsselung'; Abschnitt = 3; Code = {
    $v = Get-CimInstance -Namespace root/cimv2/Security/MicrosoftVolumeEncryption -ClassName Win32_EncryptableVolume -Filter "DriveLetter='$env:SystemDrive'"
    if (-not $v) { Befund 'Laufwerksverschlüsselung' 'info' 'Auf diesem Gerät nicht verfügbar.'; return }
    if ($v.ProtectionStatus -eq 1) { Befund 'Laufwerksverschlüsselung' 'info' 'Eingeschaltet. Wichtig: Wissen Sie, wo der Wiederherstellungsschlüssel liegt? Ohne ihn sind die Daten im Notfall verloren.' 'https://aka.ms/myrecoverykey' 'Schlüssel suchen' }
    else { Befund 'Laufwerksverschlüsselung' 'info' 'Ausgeschaltet. Bei Verlust oder Diebstahl wären die Daten lesbar, bei einem Laptop ist das ein Thema.' }
} }
@{ Name = 'Datensicherung'; Abschnitt = 3; Code = {
    $p = @(Programmliste | Where-Object DisplayName -match 'Veeam|Acronis|Macrium|AOMEI|EaseUS Todo|Paragon.*(Backup|Festplatten)|Duplicati|Backblaze|Carbonite|Synology (Active Backup|Drive)|Hyper Backup|Personal Backup|Ashampoo Backup|Cobian|Arq|restic|UrBackup' | ForEach-Object DisplayName)
    $fh = Test-Path "$env:LOCALAPPDATA\Microsoft\Windows\FileHistory\Configuration\Config1.xml"
    if ($fh) { $p += 'Windows-Dateiversionsverlauf' }
    if ($p) { Befund 'Datensicherung' 'info' "Eingerichtet: $(Aufzaehlung $p). Ob die Sicherung wirklich läuft und sich zurückspielen lässt, zeigt nur ein Test." }
    else { Befund 'Datensicherung' 'pruefen' 'Kein Sicherungsprogramm gefunden. Gibt es eine andere Sicherung, zum Beispiel von Hand auf eine externe Platte?' }
} }
@{ Name = 'Manipulationen'; Abschnitt = 3; Code = {
    $fund = @()
    $hosts = @(Get-Content "$env:SystemRoot\System32\drivers\etc\hosts" -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\s*[0-9a-f:.]+\s+\S' -and $_ -notmatch 'localhost|docker\.internal|\.ts\.net' })
    if ($hosts) { $fund += "Hosts-Datei mit $($hosts.Count) zusätzlichen Zeile(n)"; $hosts | Select-Object -First 20 | ForEach-Object { Detail 'Manipulationen' 'Hosts-Datei' $_.Trim() } }
    $ie = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    if ($ie.ProxyEnable -and $ie.ProxyServer) { $fund += "Proxy $($ie.ProxyServer)" }
    if ($ie.AutoConfigURL) { $fund += "Proxy-Skript $($ie.AutoConfigURL)" }
    $verwaltet = (Get-CimInstance Win32_ComputerSystem).PartOfDomain -or (Test-Path 'HKLM:\SYSTEM\CurrentControlSet\Control\CloudDomainJoin\JoinInfo\*')
    foreach ($b in @('Chrome', 'Google\Chrome'), @('Edge', 'Microsoft\Edge'), @('Firefox', 'Mozilla\Firefox')) {
        foreach ($h in 'HKLM:', 'HKCU:') {
            $k = "$h\SOFTWARE\Policies\$($b[1])"
            if (-not (Test-Path $k)) { continue }
            $w = Get-ItemProperty $k
            $namen = @($w.PSObject.Properties.Name | Where-Object { $_ -match '^(HomepageLocation|DefaultSearchProvider.*|NewTabPageLocation|Proxy.*)$' })
            if (Test-Path "$k\ExtensionInstallForcelist") { $namen += 'erzwungene Erweiterungen' }
            if ($namen) { $fund += "Vorgaben in $($b[0]) ($($namen[0]))"; Detail 'Manipulationen' "Richtlinien $($b[0])" ($namen -join ', ') }
        }
    }
    $sprung = if ($hosts) { "notepad.exe|$env:SystemRoot\System32\drivers\etc\hosts", 'Hosts-Datei' } elseif ("$fund" -match 'Proxy') { 'ms-settings:network-proxy', 'Proxy' } else { 'reiter:Technik', 'Technik' }
    if (-not $fund) { Befund 'Umleitungen und Browser-Vorgaben' 'ok' 'Hosts-Datei, Proxy und Browser-Richtlinien sind unauffällig.' }
    elseif ($verwaltet) { Befund 'Umleitungen und Browser-Vorgaben' 'info' "Von der Firmen-IT vorgegeben oder zu klären: $(Aufzaehlung $fund)." }
    else { Befund 'Umleitungen und Browser-Vorgaben' 'pruefen' "Auf einem Privatgerät ungewöhnlich: $(Aufzaehlung $fund)." $sprung[0] $sprung[1] }
} }
@{ Name = 'Startdauer'; Abschnitt = 4; Code = {
    $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-Diagnostics-Performance/Operational'; Id = 100 } -MaxEvents 5 -ErrorAction SilentlyContinue)
    $sek = @(foreach ($e in $ev) { $x = [xml]$e.ToXml(); [math]::Round([double](($x.Event.EventData.Data | Where-Object Name -eq 'BootTime').'#text') / 1000) })
    if (-not $sek) {
        $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        Befund 'Startdauer' 'unbekannt' $(if ($admin) { 'Windows hat keine Startzeiten aufgezeichnet.' } else { 'Die Startzeiten sind nur mit Administratorrechten lesbar.' }); return
    }
    Fakt 'Dauer des letzten Starts' $sek[0] 'weniger' 's'
    Detail 'Tempo' 'Letzte Starts' (($sek | ForEach-Object { "$_ s" }) -join ', ')
    $m = @($sek | Sort-Object)[[math]::Floor($sek.Count / 2)]
    $text = "Windows braucht zuletzt etwa $m Sekunden, bis nach dem Einschalten alles geladen ist."
    if ($m -gt 120) { Befund 'Startdauer' 'kritisch' $text } elseif ($m -gt 60) { Befund 'Startdauer' 'pruefen' $text } else { Befund 'Startdauer' 'ok' $text }
} }
@{ Name = 'Autostart'; Abschnitt = 4; Code = {
    $stellen = @(
        , @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run')
        , @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32')
        , @('HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run')
    )
    $an = @()
    foreach ($s in $stellen) {
        if (-not (Test-Path $s[0])) { continue }
        $k = Get-Item $s[0]; $frei = Get-Item $s[1] -ErrorAction SilentlyContinue
        foreach ($n in $k.GetValueNames() | Where-Object { $_ }) {
            $b = if ($frei) { $frei.GetValue($n) }
            $aus = $b -and ($b[0] -band 1)     # ungerades erstes Byte = im Task-Manager abgeschaltet
            Detail 'Autostart' $(if ($aus) { "$n (aus)" } else { $n }) $k.GetValue($n)
            if (-not $aus) { $an += $n -replace '_[0-9A-F]{16,}$' }
        }
    }
    foreach ($o in @("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup", 'HKCU:'), @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup", 'HKLM:')) {
        $frei = Get-Item "$($o[1])\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder" -ErrorAction SilentlyContinue
        foreach ($f in Get-ChildItem $o[0] -File -ErrorAction SilentlyContinue | Where-Object Name -ne 'desktop.ini') {
            $b = if ($frei) { $frei.GetValue($f.Name) }
            $aus = $b -and ($b[0] -band 1)
            Detail 'Autostart' $(if ($aus) { "$($f.BaseName) (aus)" } else { $f.BaseName }) $f.FullName
            if (-not $aus) { $an += $f.BaseName }
        }
    }
    Fakt 'Programme im Autostart' $an.Count 'weniger'
    $text = if ($an) { "$($an.Count) Programme starten mit Windows: $(Aufzaehlung $an 6)." } else { 'Es starten keine zusätzlichen Programme mit Windows.' }
    if ($an.Count -gt 8) { Befund 'Autostart' 'pruefen' "$text Vieles davon ist meist entbehrlich." 'ms-settings:startupapps' 'Autostart' }
    else { Befund 'Autostart' 'ok' $text 'ms-settings:startupapps' 'Autostart' }
    Get-Process | Group-Object Name | ForEach-Object { [pscustomobject]@{ N = $_.Name; C = $_.Count; M = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } |
        Sort-Object M -Descending | Select-Object -First 10 | ForEach-Object { Detail 'Größte RAM-Verbraucher' $_.N ('{0:N0} MB in {1} Prozessen' -f ($_.M / 1MB), $_.C) }
} }
@{ Name = 'Abstürze und Fehler'; Abschnitt = 5; Code = {
    $seit = (Get-Date).AddDays(-30)
    function Ereignisse($Quelle, $Ids) {
        $f = @{ LogName = 'System'; ProviderName = $Quelle; StartTime = $seit }
        if ($Ids) { $f.Id = $Ids }
        @(Still { Get-WinEvent -FilterHashtable $f -MaxEvents 500 -ErrorAction Stop })
    }
    $blau = @(Ereignisse 'Microsoft-Windows-WER-SystemErrorReporting' 1001 | Where-Object { $_ })
    $hart = @(Ereignisse 'Microsoft-Windows-Kernel-Power' 41 | Where-Object { $_ })
    $platte = @(@(Ereignisse 'disk' (7, 51, 153)) + @(Ereignisse 'Ntfs' 55) + @(Ereignisse 'Microsoft-Windows-Ntfs' 55) | Where-Object { $_ })
    $whea = @(Ereignisse 'Microsoft-Windows-WHEA-Logger' $null | Where-Object { $_ -and $_.Level -in 1, 2, 3 })
    $blau + $hart + $platte + $whea | Sort-Object TimeCreated -Descending | Select-Object -First 25 | ForEach-Object {
        Detail 'Fehler der letzten 30 Tage' ('{0:dd.MM.yyyy HH:mm}' -f $_.TimeCreated) "$($_.ProviderName) $($_.Id): $(("$($_.Message)" -split "`r?`n")[0])" }
    if ($blau) { Befund 'Bluescreens' 'kritisch' "$($blau.Count) in den letzten 30 Tagen, zuletzt am $($blau[0].TimeCreated.ToString('dd.MM.yyyy'))." 'perfmon.exe|/rel' 'Zuverlässigkeit' }
    else { Befund 'Bluescreens' 'ok' 'Keine in den letzten 30 Tagen.' }
    if ($hart.Count -gt $blau.Count) { Befund 'Unerwartetes Ausschalten' 'pruefen' "$($hart.Count)-mal in 30 Tagen ging der Rechner aus, ohne herunterzufahren: Absturz, Stromausfall oder langer Druck auf den Einschaltknopf." 'perfmon.exe|/rel' 'Zuverlässigkeit' }
    if ($platte) { Befund 'Festplattenfehler' 'kritisch' "Windows hat in 30 Tagen $($platte.Count) Fehler beim Zugriff auf Laufwerke protokolliert. Bitte zuerst die Daten sichern." }
    else { Befund 'Festplattenfehler' 'ok' 'Keine in den letzten 30 Tagen protokolliert.' }
    if ($whea) { Befund 'Hardwarefehler' 'pruefen' "Prozessor, Speicher oder Mainboard haben $($whea.Count) Fehler gemeldet." }
    $app = @(Still { Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error'; Id = 1000; StartTime = $seit } -MaxEvents 500 -ErrorAction Stop } | Where-Object { $_ })
    $haeufig = @($app | Group-Object { $_.Properties[0].Value } | Sort-Object Count -Descending)
    $haeufig | Select-Object -First 8 | ForEach-Object { Detail 'Programmabstürze (30 Tage)' $_.Name "$($_.Count)-mal" }
    if ($haeufig -and $haeufig[0].Count -ge 5) { Befund 'Programmabstürze' 'pruefen' "$($haeufig[0].Name) ist in 30 Tagen $($haeufig[0].Count)-mal abgestürzt." 'perfmon.exe|/rel' 'Zuverlässigkeit' }
    else { Befund 'Programmabstürze' 'ok' "$($app.Count) in den letzten 30 Tagen, kein auffälliges Muster." }
} }
@{ Name = 'Geräte und Treiber'; Abschnitt = 5; Code = {
    # 22 = bewusst deaktiviert, 45 = gerade nicht angeschlossen
    $kaputt = @(Get-CimInstance Win32_PnPEntity -Filter 'ConfigManagerErrorCode<>0' | Where-Object ConfigManagerErrorCode -notin 22, 45)
    $kaputt | ForEach-Object { Detail 'Geräte mit Problem' $(if ($_.Name) { $_.Name } else { 'Unbekanntes Gerät' }) "Code $($_.ConfigManagerErrorCode), $($_.DeviceID)" }
    if ($kaputt) { Befund 'Geräte und Treiber' 'pruefen' "$($kaputt.Count) Gerät(e) ohne funktionierenden Treiber: $(Aufzaehlung ($kaputt | ForEach-Object { if ($_.Name) { $_.Name } else { 'Unbekanntes Gerät' } }))." 'devmgmt.msc' 'Geräte-Manager' }
    else { Befund 'Geräte und Treiber' 'ok' 'Alle Geräte arbeiten mit passendem Treiber.' }
} }
@{ Name = 'Bildschirm'; Abschnitt = 6; Code = {
    Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class GrafSchirm {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DD { public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text; public int Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string ID; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DM {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Dev; public short Spec, Drv, Size, Extra; public int Fields, X, Y, Orient, Fixed;
    public short Color, Duplex, YRes, TT, Collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public short Log; public int Bpp, W, H, Flags, Hz;
    public int a, b, c, d, e, f, g, h; }
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string d, int i, ref DD o, int f);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string d, int i, ref DM o);
  static DM NeuM() { DM m = new DM(); m.Size = (short)Marshal.SizeOf(typeof(DM)); return m; }
  static DD NeuD() { DD d = new DD(); d.cb = Marshal.SizeOf(typeof(DD)); return d; }
  // je Schirm: Name, ID, Breite, Höhe, Hz, Hauptschirm, danach alle Modi als B,H,Hz
  public static List<object[]> Liste() {
    var l = new List<object[]>(); DD d = NeuD();
    for (int i = 0; EnumDisplayDevices(null, i, ref d, 0); i++) {
      if ((d.Flags & 1) != 0) {
        DM m = NeuM(); EnumDisplaySettings(d.Name, -1, ref m);
        DD s = NeuD(); EnumDisplayDevices(d.Name, 0, ref s, 1);
        var modi = new List<int[]>(); DM x = NeuM();
        for (int k = 0; EnumDisplaySettings(d.Name, k, ref x); k++) modi.Add(new int[] { x.W, x.H, x.Hz });
        l.Add(new object[] { s.Text, s.ID, m.W, m.H, m.Hz, (d.Flags & 4) != 0, modi });
      }
      d = NeuD();
    }
    return l; }
}
'@
    $dpi = Still { (Get-ItemProperty 'HKCU:\Control Panel\Desktop\WindowMetrics').AppliedDPI }
    $nr = 0
    foreach ($m in [GrafSchirm]::Liste()) {
        $nr++
        $name = if ($m[0]) { $m[0] } else { "Bildschirm $nr" }
        $b = $m[2]; $h = $m[3]; $hz = $m[4]; $soll = $null; $zoll = 0
        # Die echte Pixelzahl steht in den Gerätedaten (EDID) des Bildschirms
        $teile = "$($m[1])" -split '#'
        $e = if ($teile.Count -ge 3) { Still { (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Enum\DISPLAY\$($teile[1])\$($teile[2])\Device Parameters").EDID } }
        if ($e -and $e.Count -ge 128) {
            $soll = @(($e[56] + (($e[58] -band 0xF0) * 16)), ($e[59] + (($e[61] -band 0xF0) * 16)))
            $zoll = [math]::Sqrt([math]::Pow($e[21], 2) + [math]::Pow($e[22], 2)) / 2.54
            for ($o = 54; $o -le 108; $o += 18) {
                if ($e[$o] -eq 0 -and $e[$o + 1] -eq 0 -and $e[$o + 3] -eq 0xFC) { $name = [Text.Encoding]::ASCII.GetString([byte[]]$e[($o + 5)..($o + 17)]).Trim() }
            }
        }
        if (-not $soll -or $soll[0] -lt 640) { $x = $m[6] | Sort-Object { $_[0] * $_[1] } | Select-Object -Last 1; $soll = @($x[0], $x[1]) }
        if ($h -gt $b) { $soll = @($soll | Sort-Object) }     # hochkant gedreht
        $maxHz = ($m[6] | Where-Object { $_[0] -eq $b -and $_[1] -eq $h } | ForEach-Object { $_[2] } | Measure-Object -Maximum).Maximum
        $skala = if ($m[5] -and $dpi) { [math]::Round($dpi / 0.96) } else { 0 }
        $werte = "$b x $h bei $hz Hz"
        if ($skala) { $werte += ", Skalierung $skala %" }
        Detail 'Bildschirm' $name "$werte, vorgesehen $($soll[0]) x $($soll[1])$(if ($zoll) { ', {0:N1} Zoll' -f $zoll }), höchstens $maxHz Hz"
        $titel = "Bildschirm: $name"
        $ziel = 'ms-settings:display', 'Anzeige'
        if ($b * $h -lt 0.95 * $soll[0] * $soll[1]) { Befund $titel 'pruefen' "Eingestellt sind $b x $h, gebaut ist er für $($soll[0]) x $($soll[1]). Dadurch wirkt das Bild unscharf. Wer größere Schrift möchte, stellt besser die Skalierung höher." @ziel }
        elseif ([math]::Abs($b / $h - $soll[0] / $soll[1]) -gt 0.03 -and $b * $h -le $soll[0] * $soll[1]) { Befund $titel 'pruefen' "Eingestellt sind $b x $h, das passt nicht zum Format des Bildschirms ($($soll[0]) x $($soll[1])). Das Bild ist verzerrt oder hat Ränder." @ziel }
        elseif ($hz -gt 1 -and $hz -lt 50) { Befund $titel 'pruefen' "$werte. Unter 50 Hz ruckelt schon der Mauszeiger, oft liegt das an Kabel oder Adapter." 'ms-settings:display-advanced' 'Bildfrequenz' }
        elseif ($hz -le 60 -and $maxHz -ge 100) { Befund $titel 'pruefen' "$werte, möglich wären $maxHz Hz. Damit läuft alles sichtbar flüssiger." 'ms-settings:display-advanced' 'Bildfrequenz' }
        elseif ($zoll -gt 9 -and $skala -and [math]::Sqrt($b * $b + $h * $h) / $zoll / ($skala / 100) -gt 150) { Befund $titel 'pruefen' "$werte. Schrift und Symbole sind dadurch sehr klein, eine höhere Skalierung liest sich leichter." @ziel }
        else { Befund $titel 'ok' "$werte, das passt zum Bildschirm." @ziel }
    }
} }
@{ Name = 'Ungewöhnliche Einstellungen'; Abschnitt = 6; Code = {
    $n = 0
    $bis = Still { [datetime](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings').PauseUpdatesExpiryTime }
    if ($bis -gt (Get-Date)) { $n++; Befund 'Updates pausiert' 'pruefen' ('Windows-Updates sind bis zum {0:dd.MM.yyyy} angehalten.' -f $bis) 'ms-settings:windowsupdate' 'Windows Update' }
    if ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').EnableLUA -eq 0) {
        $n++; Befund 'Benutzerkontensteuerung' 'kritisch' 'Die Nachfrage „Möchten Sie zulassen ...“ ist abgeschaltet. Programme bekommen dadurch ungefragt volle Rechte.' 'UserAccountControlSettings.exe' 'Einstellen' }
    if ((Lauf 'powercfg.exe' '/getactivescheme' 15) -match 'a1841308-3541-4fab-bc81-f71556f20b4a') {
        $n++; Befund 'Energiesparplan' 'pruefen' 'Der Rechner läuft dauerhaft im Energiesparmodus und ist dadurch langsamer als nötig.' 'control.exe|powercfg.cpl' 'Energie' }
    $schrift = Still { (Get-ItemProperty 'HKCU:\Software\Microsoft\Accessibility').TextScaleFactor }
    if ($schrift -gt 100) { $n++; Befund 'Schriftgröße' 'info' "Die Schrift ist auf $schrift % vergrößert. Vermutlich gewollt." 'ms-settings:easeofaccess-display' 'Textgröße' }
    if ([int](Still { (Get-ItemProperty 'HKCU:\Control Panel\Accessibility\HighContrast').Flags }) -band 1) { $n++; Befund 'Hoher Kontrast' 'info' 'Das Kontrastdesign ist eingeschaltet. Ist das gewollt?' 'ms-settings:easeofaccess-highcontrast' 'Kontrast' }
    $tz = (Get-TimeZone).Id
    if ($tz -ne 'W. Europe Standard Time') { $n++; Befund 'Zeitzone' 'pruefen' "Eingestellt ist $((Get-TimeZone).DisplayName)." 'ms-settings:dateandtime' 'Datum und Uhrzeit' }
    if (-not $n) { Befund 'Weitere Einstellungen' 'ok' 'Update-Pause, Benutzerkontensteuerung, Energieplan, Schriftgröße, Kontrast und Zeitzone sind unauffällig.' 'ms-settings:' 'Einstellungen' }
} }
@{ Name = 'Browser'; Abschnitt = 7; Code = {
    Add-Type -AssemblyName System.Web.Extensions
    # ConvertFrom-Json scheitert in 5.1 an großen Dateien und an Schlüsseln, die sich nur in Groß/klein unterscheiden
    $js = New-Object Web.Script.Serialization.JavaScriptSerializer
    $js.MaxJsonLength = [int]::MaxValue; $js.RecursionLimit = 500
    function Lesen($Pfad) {
        $d = [IO.File]::Open($Pfad, 'Open', 'Read', 'ReadWrite, Delete')
        try { (New-Object IO.StreamReader $d, ([Text.Encoding]::UTF8)).ReadToEnd() } finally { $d.Close() }
    }
    function Json($Pfad) { if (Test-Path -LiteralPath $Pfad) { Still { $js.DeserializeObject((Lesen $Pfad)) } } }
    function Tief($Von, [string[]]$Weg) {
        foreach ($k in $Weg) { if ($Von -is [Collections.IDictionary] -and $Von.ContainsKey($k)) { $Von = $Von[$k] } else { return } }
        $Von
    }
    $bekannt = '(^|\.)(whatsapp\.com|google\.(com|de)|youtube\.com|microsoft\.com|office\.com|live\.com|cloud\.microsoft|slack\.com|zoom\.us|facebook\.com|messenger\.com|instagram\.com|x\.com|twitter\.com|linkedin\.com|gmx\.net|web\.de|t-online\.de|telekom\.de|amazon\.de|ebay\.de|kleinanzeigen\.de|paypal\.com|spotify\.com|discord\.com|telegram\.org)$'
    $verdacht = 'PDF ?(Converter|Search)|Search (Manager|Encrypt|Marquis)|WebAdvisor|WebCompanion|Safe ?Search|Coupon|Honey|Video Downloader|New ?Tab|Wave|OneLaunch|Weather|Converter'
    $alle = New-Object Collections.ArrayList
    function Fund($Browser, $Profil, $Typ, $Name, $Version, $Hinweis, $Adresse) {
        $null = $alle.Add([pscustomobject]@{ Art = 'Browser'; Browser = $Browser; Profil = $Profil; Typ = $Typ; Name = $Name; Version = $Version; Hinweis = $Hinweis; Adresse = $Adresse })
    }

    $chromium = @(
        , @('Chrome', "$env:LOCALAPPDATA\Google\Chrome\User Data", 'chrome')
        , @('Edge', "$env:LOCALAPPDATA\Microsoft\Edge\User Data", 'edge')
        , @('Brave', "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\User Data", 'brave')
        , @('Vivaldi', "$env:LOCALAPPDATA\Vivaldi\User Data", 'vivaldi')
        , @('Opera', "$env:APPDATA\Opera Software\Opera Stable", 'opera')
    )
    foreach ($b in $chromium) {
        if (-not (Test-Path $b[1])) { continue }
        $profile = @(@(Get-Item $b[1]) + @(Get-ChildItem $b[1] -Directory) | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'Preferences') })
        foreach ($pr in $profile) {
            $pf = Json (Join-Path $pr.FullName 'Preferences')
            $sicher = Json (Join-Path $pr.FullName 'Secure Preferences')
            $wer = Tief $pf 'profile', 'name'; if (-not $wer) { $wer = $pr.Name }
            $satz = @{}
            foreach ($q in $pf, $sicher) { $e = Tief $q 'extensions', 'settings'; if ($e) { foreach ($k in $e.Keys) { $satz[$k] = $e[$k] } } }
            $ordner = @{}
            foreach ($o in Get-ChildItem (Join-Path $pr.FullName 'Extensions') -Directory -ErrorAction SilentlyContinue) {
                $v = Get-ChildItem $o.FullName -Directory | Sort-Object LastWriteTime | Select-Object -Last 1
                if ($v) { $ordner[$o.Name] = $v.FullName }
            }
            # Location 4 = aus einem Ordner geladen, liegt nicht unter Extensions
            foreach ($k in @($satz.Keys)) { if ((Tief $satz[$k] 'location') -eq 4) { $ordner[$k] = [string](Tief $satz[$k] 'path') } }
            foreach ($id in $ordner.Keys) {
                $ort = Tief $satz[$id] 'location'
                if ($ort -in 5, 10) { continue }                  # Bestandteil des Browsers
                $m = Json (Join-Path $ordner[$id] 'manifest.json')
                $name = [string](Tief $m 'name')
                if ($name -match '^__MSG_(.+)__$') {
                    $schl = $Matches[1]
                    foreach ($sprache in 'de', (Tief $m 'default_locale'), 'en') {
                        $t = Json (Join-Path $ordner[$id] "_locales\$sprache\messages.json")
                        $treffer = if ($t) { $t.Keys | Where-Object { $_ -eq $schl } | Select-Object -First 1 }
                        if ($treffer) { $name = [string](Tief $t[$treffer] 'message'); break }
                    }
                }
                if (-not $name) { $name = $id }
                $grund = Tief $satz[$id] 'disable_reasons'
                $aus = (Tief $satz[$id] 'state') -eq 0 -or ($grund -is [array] -and $grund.Count) -or ($grund -is [int] -and $grund -gt 0)
                $h = if ($ort -eq 4) { 'aus einem Ordner geladen, nicht aus dem Store' } elseif ($ort -in 7, 9) { 'per Richtlinie erzwungen' }
                     elseif ($ort -in 2, 3, 6) { 'von einem anderen Programm installiert' } elseif ($name -match $verdacht) { 'Name ist typisch für Werbe-Erweiterungen' } else { '' }
                if ($aus) { $h = 'abgeschaltet' }
                Fund $b[0] $wer 'Erweiterung' $name ([string](Tief $m 'version')) $h "$($b[2])://extensions/?id=$id"
            }
            $n = Tief $pf 'profile', 'content_settings', 'exceptions', 'notifications'
            if ($n) { foreach ($k in $n.Keys) { if ((Tief $n[$k] 'setting') -eq 1) {
                $wirt = ($k -split ',')[0] -replace '^\w+://(\[\*\.\])?' -replace ':\d+$'
                Fund $b[0] $wer 'Benachrichtigung' $wirt '' $(if ($wirt -match $bekannt) { 'bekannter Dienst' } else { 'kennen Sie die Seite?' }) "$($b[2])://settings/content/notifications"
            } } }
            $suche = Tief $pf 'default_search_provider_data', 'template_url_data', 'short_name'
            if (-not $suche) { $suche = Tief $sicher 'default_search_provider_data', 'template_url_data', 'short_name' }
            if ($suche -and $suche -notmatch '^(Google|(Microsoft )?Bing|DuckDuckGo|Ecosia|Startpage|Qwant|Brave)') { Fund $b[0] $wer 'Suchmaschine' $suche '' 'ungewöhnlich' "$($b[2])://settings/search" }
            foreach ($q in $pf, $sicher) {
                if ((Tief $q 'session', 'restore_on_startup') -in 4, 5) { foreach ($u in @(Tief $q 'session', 'startup_urls')) { if ($u) { Fund $b[0] $wer 'Startseite' $u '' '' "$($b[2])://settings/onStartup" } } }
            }
        }
    }

    foreach ($pr in Get-ChildItem "$env:APPDATA\Mozilla\Firefox\Profiles" -Directory -ErrorAction SilentlyContinue) {
        $x = Json (Join-Path $pr.FullName 'extensions.json')
        foreach ($a in @(Tief $x 'addons')) {
            if ((Tief $a 'type') -ne 'extension' -or (Tief $a 'location') -match '^app-(builtin|system)' -or (Tief $a 'id') -match '@(search\.)?mozilla\.(org|com)$') { continue }
            $name = [string](Tief $a 'defaultLocale', 'name')
            $h = if (-not (Tief $a 'active')) { 'abgeschaltet' } elseif (Tief $a 'foreignInstall') { 'von einem anderen Programm installiert' } elseif ($name -match $verdacht) { 'Name ist typisch für Werbe-Erweiterungen' } else { '' }
            Fund 'Firefox' $pr.Name 'Erweiterung' $name ([string](Tief $a 'version')) $h 'about:addons'
        }
        $db = Join-Path $pr.FullName 'permissions.sqlite'
        if (Test-Path -LiteralPath $db) {
            # SQLite bringt Windows mit. Gelesen wird eine Kopie, Firefox hält das Original offen.
            Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class GrafSql {
  [DllImport("winsqlite3")] static extern int sqlite3_open_v2(byte[] f, out IntPtr db, int flags, IntPtr vfs);
  [DllImport("winsqlite3")] static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int n, out IntPtr st, IntPtr tail);
  [DllImport("winsqlite3")] static extern int sqlite3_step(IntPtr st);
  [DllImport("winsqlite3")] static extern IntPtr sqlite3_column_text(IntPtr st, int c);
  [DllImport("winsqlite3")] static extern int sqlite3_column_bytes(IntPtr st, int c);
  [DllImport("winsqlite3")] static extern int sqlite3_finalize(IntPtr st);
  [DllImport("winsqlite3")] static extern int sqlite3_close(IntPtr db);
  static byte[] U(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }
  public static List<string> Spalte(string datei, string sql) {
    var l = new List<string>(); IntPtr db, st;
    if (sqlite3_open_v2(U(datei), out db, 2, IntPtr.Zero) != 0) { sqlite3_close(db); throw new Exception("SQLite kann die Datei nicht öffnen"); }
    try {
      if (sqlite3_prepare_v2(db, U(sql), -1, out st, IntPtr.Zero) != 0) throw new Exception("SQLite kann die Abfrage nicht lesen");
      while (sqlite3_step(st) == 100) { IntPtr p = sqlite3_column_text(st, 0); var b = new byte[sqlite3_column_bytes(st, 0)]; if (b.Length > 0) Marshal.Copy(p, b, 0, b.Length); l.Add(Encoding.UTF8.GetString(b)); }
      sqlite3_finalize(st);
    } finally { sqlite3_close(db); }
    return l; }
}
'@
            $kopie = Join-Path $env:TEMP "graf-rechte-$PID.sqlite"
            try {
                foreach ($endung in '', '-wal') { if (Test-Path -LiteralPath "$db$endung") {
                    $von = [IO.File]::Open("$db$endung", 'Open', 'Read', 'ReadWrite, Delete')
                    try { $nach = [IO.File]::Create("$kopie$endung"); try { $von.CopyTo($nach) } finally { $nach.Close() } } finally { $von.Close() }
                } }
                foreach ($o in [GrafSql]::Spalte($kopie, "SELECT origin FROM moz_perms WHERE type='desktop-notification' AND permission=1")) {
                    $wirt = $o -replace '^\w+://' -replace '\^.*$' -replace ':\d+$'
                    Fund 'Firefox' $pr.Name 'Benachrichtigung' $wirt '' $(if ($wirt -match $bekannt) { 'bekannter Dienst' } else { 'kennen Sie die Seite?' }) 'about:preferences#privacy'
                }
            } finally { Remove-Item "$kopie*" -ErrorAction SilentlyContinue }
        }
    }

    $alle
    $er = @($alle | Where-Object { $_.Typ -eq 'Erweiterung' -and $_.Hinweis -ne 'abgeschaltet' })
    $komisch = @($er | Where-Object Hinweis)
    $be = @($alle | Where-Object Typ -eq 'Benachrichtigung')
    $fremd = @($be | Where-Object Hinweis -ne 'bekannter Dienst')
    Fakt 'Browser-Erweiterungen' $er.Count 'weniger'
    Fakt 'Benachrichtigungen von Webseiten' $be.Count 'weniger'
    # Überblick und Bericht nennen nur Zahlen. Namen und Adressen zeigt der Reiter erst auf Wunsch.
    if ($komisch) { Befund 'Browser-Erweiterungen' 'pruefen' "$($er.Count) aktiv, $($komisch.Count) davon sollte man sich ansehen." 'reiter:Browser' 'Browser' }
    elseif ($er.Count -gt 8) { Befund 'Browser-Erweiterungen' 'pruefen' "$($er.Count) aktiv. Jede kann mitlesen und bremst, meist genügen zwei oder drei." 'reiter:Browser' 'Browser' }
    else { Befund 'Browser-Erweiterungen' 'ok' $(if ($er) { "$($er.Count) aktiv, keine davon auffällig." } else { 'Keine zusätzlichen Erweiterungen aktiv.' }) 'reiter:Browser' 'Browser' }
    if ($fremd) { Befund 'Benachrichtigungen von Webseiten' 'pruefen' "$($be.Count) Webseiten dürfen Meldungen einblenden, $($fremd.Count) davon sind keine bekannten Dienste. Daher kommen oft falsche Virenwarnungen." 'reiter:Browser' 'Browser' }
    else { Befund 'Benachrichtigungen von Webseiten' 'ok' $(if ($be) { "$($be.Count) bekannte Dienste dürfen Meldungen einblenden." } else { 'Keine Webseite darf Meldungen einblenden.' }) 'reiter:Browser' 'Browser' }
    $su = @($alle | Where-Object Typ -eq 'Suchmaschine')
    if ($su) { Befund 'Suchmaschine' 'pruefen' "In $($su.Count) Browser-Profil(en) ist eine ungewöhnliche Suchmaschine eingestellt. Das machen oft untergeschobene Programme." 'reiter:Browser' 'Browser' }
} }
)

# ---------- Einschätzung und Vergleich (reine Rechenfunktionen, siehe werkzeug/pruefe.ps1) ----------
# Baujahr des Prozessors und ob Windows 11 ihn offiziell unterstützt ($null = unbekannt)
function CpuAlter([string]$Name) {
    $intel = @{ 2 = 2011; 3 = 2012; 4 = 2013; 5 = 2015; 6 = 2015; 7 = 2017; 8 = 2018; 9 = 2019; 10 = 2020; 11 = 2021; 12 = 2022; 13 = 2023; 14 = 2024 }
    $amd = @{ 1 = 2017; 2 = 2018; 3 = 2019; 4 = 2020; 5 = 2021; 6 = 2022; 7 = 2023; 8 = 2024; 9 = 2024 }
    $g = 0
    if ($Name -match 'i[3579]-(\d{4,5})') { $z = $Matches[1]; $g = if ($z.Length -eq 5 -or $z[0] -eq '1') { [int]$z.Substring(0, 2) } else { [int]$z.Substring(0, 1) } }
    elseif ($Name -match '\bm[357]-(\d)') { $g = [int]$Matches[1] }
    if ($g -and $intel[$g]) { return @{ Jahr = $intel[$g]; Elf = $g -ge 8 } }
    if ($Name -match 'Core\(TM\)2|i[3579] CPU') { return @{ Jahr = 2010; Elf = $false } }
    if ($Name -match 'Ryzen AI|Core\(TM\) (Ultra|[3579] )') { return @{ Jahr = 2024; Elf = $true } }
    if ($Name -match 'Ryzen.*?\b(\d)\d{3}') { $g = [int]$Matches[1]; return @{ Jahr = $amd[$g]; Elf = $g -ge 2 } }
    if ($Name -match '\bN(\d{2,3})\b') { return @{ Jahr = 2023; Elf = $true } }
    if ($Name -match '\b[NJ]([2-6])\d{3}\b') { $g = [int]$Matches[1]; return @{ Jahr = $(if ($g -ge 4) { 2019 } else { 2015 }); Elf = $g -ge 4 } }
    @{ Jahr = $null; Elf = $null }
}
function Einschaetzung([hashtable]$f, [int]$Heute = (Get-Date).Year) {
    if ($f.VM) { return @{ Titel = 'Lohnt sich das Gerät noch?'; Text = 'Das ist ein virtueller Rechner, dafür gibt es keine Einschätzung.' } }
    if (-not $f.Cpu -or -not $f.RamGB -or -not $f.Build) { return @{ Titel = 'Lohnt sich das Gerät noch?'; Text = 'Dafür fehlen Angaben, siehe Technik.' } }
    $c = CpuAlter $f.Cpu
    $alt = if ($c.Jahr) { $Heute - $c.Jahr } else { 0 }
    $teile = @()
    if ($f.DiskKrank) { $teile += 'das Laufwerk tauschen (vorher Daten sichern)' }
    elseif ($f.Hdd) { $teile += 'eine SSD statt der Magnetfestplatte einbauen' }
    if ($f.RamGB -lt 7.5 -or ($f.RamGB -lt 15 -and $f.RamBelegt -ge 80)) {
        $teile += if ($f.Slots -gt $f.SlotsBelegt) { 'mehr Arbeitsspeicher einbauen, ein Steckplatz ist frei' } else { 'mehr Arbeitsspeicher einbauen, falls das Gerät es zulässt' }
    }
    if ($f.Akku -and $f.Akku -lt 70) { $teile += 'den Akku erneuern' }
    $jahr = if ($c.Jahr) { "Der Prozessor stammt etwa aus dem Jahr $($c.Jahr)." } else { 'Das Alter des Prozessors ließ sich nicht bestimmen.' }
    $zehn = $f.Build -lt 22000
    $zusatz = ''
    if ($zehn -and $c.Elf -ne $false) {
        $zusatz = if ($f.Tpm) { ' Dazu gehört das kostenlose Update auf Windows 11.' } else { ' Für Windows 11 fehlt noch das Sicherheitsmodul TPM 2.0. Oft ist es nur im BIOS abgeschaltet.' }
    } elseif (-not $zehn -and $c.Elf -eq $false) { $zusatz = ' Windows 11 läuft, unterstützt diesen Prozessor aber offiziell nicht. Künftige Updates können ausbleiben.' }

    $esu = if ($Heute -le 2027) { 'und für Windows 10 gibt es privat nur noch mit Anmeldung zum ESU-Programm Sicherheitsupdates, längstens bis 12.10.2027. Das verschafft Zeit für den Wechsel.' } else { 'und Windows 10 bekommt privat keine Sicherheitsupdates mehr.' }
    if ($zehn -and $c.Elf -eq $false) { return @{ Titel = 'Einschätzung: ersetzen'; Text = "$jahr Windows 11 unterstützt ihn nicht, $esu Geld für Aufrüstung ist in einem neuen Gerät besser angelegt." } }
    if ($alt -ge 9 -and $teile.Count -ge 2) { return @{ Titel = 'Einschätzung: eher ersetzen'; Text = "$jahr Zu tun wäre: $($teile -join '; '). Bei mehreren Baustellen in diesem Alter lohnt sich meist ein neues Gerät.$zusatz" } }
    if ($teile) { return @{ Titel = 'Einschätzung: aufrüsten lohnt sich'; Text = "$jahr Sinnvoll ist: $($teile -join '; ').$zusatz" } }
    @{ Titel = 'Einschätzung: pflegen genügt'; Text = "$jahr Die Hardware reicht für den Alltag, es braucht keine neuen Teile.$zusatz" }
}
# Stand = Werte und Befunde eines Laufs. Ergebnis: eine Zeile je Wert und je Befund, der sich geändert hat.
function Vergleiche($Alt, $Neu) {
    $toleranz = @{ 'Freier Platz auf C:' = 1; 'Dauer des letzten Starts' = 5 }
    foreach ($n in $Neu.Werte) {
        $a = $Alt.Werte | Where-Object Name -eq $n.Name | Select-Object -First 1
        if (-not $a) { continue }
        $d = [double]$n.Wert - [double]$a.Wert
        $urteil = if ([math]::Abs($d) -le [double]$toleranz[$n.Name]) { 'gleich' } elseif (($d -gt 0) -eq ($n.Besser -eq 'mehr')) { 'besser' } else { 'schlechter' }
        [pscustomobject]@{ Was = $n.Name; Vorher = ('{0:0.#} {1}' -f [double]$a.Wert, $n.Einheit).Trim(); Nachher = ('{0:0.#} {1}' -f [double]$n.Wert, $n.Einheit).Trim(); Urteil = $urteil }
    }
    $rang = @{ ok = 0; info = 0; pruefen = 1; kritisch = 2 }
    $wort = @{ ok = 'in Ordnung'; info = 'in Ordnung'; pruefen = 'prüfen'; kritisch = 'kritisch' }
    $titel = @(@($Alt.Befunde) + @($Neu.Befunde) | Where-Object { $_ } | ForEach-Object Titel | Select-Object -Unique)
    foreach ($t in $titel) {
        if ($t -in $Neu.Werte.Name -and $t -in $Alt.Werte.Name) { continue }     # steht schon als Zahl da
        $a = $Alt.Befunde | Where-Object Titel -eq $t | Select-Object -First 1
        $n = $Neu.Befunde | Where-Object Titel -eq $t | Select-Object -First 1
        # Manche Befunde gibt es nur, wenn etwas nicht stimmt. Fehlt einer, zählt das nur, wenn die Prüfung selbst lief.
        if (-not $n) { if ($a.Pruefung -in $Neu.Fehler) { continue }; $n = @{ Status = 'ok' } }
        if (-not $a) { if ($n.Pruefung -in $Alt.Fehler) { continue }; $a = @{ Status = 'ok' } }
        if ($null -eq $rang[[string]$a.Status] -or $null -eq $rang[[string]$n.Status]) { continue }
        $d = $rang[[string]$n.Status] - $rang[[string]$a.Status]
        if ($d) { [pscustomobject]@{ Was = $t; Vorher = $wort[[string]$a.Status]; Nachher = $wort[[string]$n.Status]; Urteil = $(if ($d -lt 0) { 'besser' } else { 'schlechter' }) } }
    }
}

# ---------- Fenster ----------
$LogoA = 'M94 10H48A44 44 0 0 0 48 98H64V78H48A24 24 0 0 1 48 30H78Z'
$LogoB = 'M57 46H96V97L79 63H41Z'
[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Schnellanalyse - Alexander Graf IT-Service" Width="1120" Height="780" MinWidth="860" MinHeight="560"
        WindowStartupLocation="CenterScreen" Background="White" FontFamily="Segoe UI" FontSize="14" Foreground="#1F2430"
        UseLayoutRounding="True" TextOptions.TextFormattingMode="Display">
  <Window.Resources>
    <Style TargetType="Button">
      <Setter Property="Background" Value="White"/><Setter Property="Foreground" Value="#1F2430"/>
      <Setter Property="BorderBrush" Value="#C5CAD3"/><Setter Property="Padding" Value="12,5"/><Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button">
        <Border x:Name="r" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="1" CornerRadius="4" Padding="{TemplateBinding Padding}">
          <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
        <ControlTemplate.Triggers>
          <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="r" Property="BorderBrush" Value="#1F2430"/></Trigger>
          <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="r" Property="BorderBrush" Value="#D98A0F"/></Trigger>
          <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.45"/></Trigger>
        </ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
    </Style>
    <Style TargetType="TabItem">
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="TabItem">
        <Border x:Name="r" Background="Transparent" BorderBrush="Transparent" BorderThickness="0,0,0,3" Padding="4,10,4,8" Margin="0,0,24,0" Cursor="Hand">
          <ContentPresenter ContentSource="Header"/></Border>
        <ControlTemplate.Triggers><Trigger Property="IsSelected" Value="True">
          <Setter TargetName="r" Property="BorderBrush" Value="#F5A524"/><Setter Property="FontWeight" Value="SemiBold"/></Trigger>
        </ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
    </Style>
    <Style TargetType="DataGrid">
      <Setter Property="AutoGenerateColumns" Value="False"/><Setter Property="IsReadOnly" Value="True"/><Setter Property="HeadersVisibility" Value="Column"/>
      <Setter Property="GridLinesVisibility" Value="Horizontal"/><Setter Property="HorizontalGridLinesBrush" Value="#E6E8EC"/>
      <Setter Property="BorderThickness" Value="0"/><Setter Property="Background" Value="White"/><Setter Property="RowHeight" Value="30"/>
      <Setter Property="CanUserResizeRows" Value="False"/><Setter Property="SelectionUnit" Value="FullRow"/>
    </Style>
    <Style TargetType="DataGridColumnHeader">
      <Setter Property="Background" Value="White"/><Setter Property="Foreground" Value="#5C6370"/><Setter Property="Padding" Value="6,8"/>
      <Setter Property="BorderBrush" Value="#1F2430"/><Setter Property="BorderThickness" Value="0,0,0,1"/>
    </Style>
    <Style TargetType="DataGridCell">
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="DataGridCell">
        <Border Background="{TemplateBinding Background}" Padding="6,0"><ContentPresenter VerticalAlignment="Center"/></Border></ControlTemplate></Setter.Value></Setter>
      <Style.Triggers><Trigger Property="IsSelected" Value="True"><Setter Property="Background" Value="#F3F4F7"/><Setter Property="Foreground" Value="#1F2430"/></Trigger></Style.Triggers>
    </Style>
  </Window.Resources>
  <DockPanel>
    <Border DockPanel.Dock="Top" Background="#111827" Padding="28,18">
      <DockPanel>
        <StackPanel DockPanel.Dock="Right" Orientation="Horizontal" VerticalAlignment="Center">
          <StackPanel Margin="0,0,28,0"><TextBlock x:Name="nKritisch" Text="0" FontSize="30" FontWeight="SemiBold" Foreground="#F87171" HorizontalAlignment="Center"/><TextBlock Text="kritisch" Foreground="#C9D3E1"/></StackPanel>
          <StackPanel Margin="0,0,28,0"><TextBlock x:Name="nPruefen" Text="0" FontSize="30" FontWeight="SemiBold" Foreground="#F5A524" HorizontalAlignment="Center"/><TextBlock Text="prüfen" Foreground="#C9D3E1"/></StackPanel>
          <StackPanel><TextBlock x:Name="nOk" Text="0" FontSize="30" FontWeight="SemiBold" Foreground="#4ADE80" HorizontalAlignment="Center"/><TextBlock Text="in Ordnung" Foreground="#C9D3E1"/></StackPanel>
        </StackPanel>
        <Viewbox Width="40" Height="40" Margin="0,0,16,0"><Canvas x:Name="Logo" Width="100" Height="100">
          <Path Data="$LogoA" Fill="White"/><Path Data="$LogoB" Fill="#F5A524"/></Canvas></Viewbox>
        <StackPanel VerticalAlignment="Center">
          <TextBlock FontSize="21" Foreground="White"><Run FontWeight="SemiBold">Schnellanalyse</Run><Run Text="   "/><Run Foreground="#9FB0C8">Alexander Graf IT-Service</Run></TextBlock>
          <TextBlock x:Name="Kopf" Text="Gerät wird gelesen ..." Foreground="#C9D3E1" Margin="0,3,16,0" TextTrimming="CharacterEllipsis"/>
        </StackPanel>
      </DockPanel>
    </Border>
    <ProgressBar x:Name="Balken" DockPanel.Dock="Top" Height="4" BorderThickness="0" Background="#243044" Foreground="#F5A524"/>
    <Border DockPanel.Dock="Bottom" BorderBrush="#E6E8EC" BorderThickness="0,1,0,0" Padding="28,12">
      <DockPanel>
        <Button x:Name="Speichern" DockPanel.Dock="Right" Content="Bericht speichern" IsEnabled="False" Background="#F5A524" BorderBrush="#F5A524" FontWeight="SemiBold" Padding="18,7"/>
        <TextBox x:Name="Kunde" DockPanel.Dock="Right" Width="200" Margin="8,0,12,0" Padding="6,5" VerticalContentAlignment="Center" BorderBrush="#C5CAD3"/>
        <TextBlock DockPanel.Dock="Right" Text="Name für den Bericht" Foreground="#5C6370" VerticalAlignment="Center"/>
        <TextBlock x:Name="Stand" Foreground="#5C6370" VerticalAlignment="Center" TextTrimming="CharacterEllipsis" Margin="0,0,16,0"/>
      </DockPanel>
    </Border>
    <TabControl x:Name="Reiter" BorderThickness="0" Background="White" Padding="0" Margin="28,6,0,0">
      <TabItem Header="Überblick">
        <ScrollViewer x:Name="Rolle" VerticalScrollBarVisibility="Auto" Padding="0,0,28,20" Focusable="False">
          <StackPanel>
            <Border x:Name="Dringend" Visibility="Collapsed" BorderBrush="#B42318" BorderThickness="4,0,0,0" Padding="14,4" Margin="0,18,0,0">
              <StackPanel><TextBlock x:Name="DringendTitel" FontSize="16" FontWeight="SemiBold"/><TextBlock x:Name="DringendText" TextWrapping="Wrap" Margin="0,3,0,0"/></StackPanel></Border>
            <Border x:Name="Urteil" Visibility="Collapsed" Background="#F3F4F7" CornerRadius="4" Padding="16,10" Margin="0,18,0,0">
              <StackPanel><TextBlock x:Name="UrteilTitel" FontSize="16" FontWeight="SemiBold"/><TextBlock x:Name="UrteilText" TextWrapping="Wrap" Margin="0,3,0,0"/></StackPanel></Border>
            <ItemsControl x:Name="Liste"><ItemsControl.ItemTemplate><DataTemplate>
              <StackPanel Margin="0,22,0,0">
                <Border BorderBrush="#1F2430" BorderThickness="0,0,0,1" Padding="0,0,0,7"><TextBlock Text="{Binding Titel}" FontSize="17" FontWeight="SemiBold"/></Border>
                <ItemsControl ItemsSource="{Binding Zeilen}"><ItemsControl.ItemTemplate><DataTemplate>
                  <Border BorderBrush="#E6E8EC" BorderThickness="0,0,0,1" Padding="0,9" Cursor="{Binding Zeiger}">
                    <Border.Style><Style TargetType="Border"><Setter Property="Background" Value="Transparent"/><Style.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="#F7F8FA"/></Trigger></Style.Triggers></Style></Border.Style>
                    <Grid><Grid.ColumnDefinitions><ColumnDefinition/><ColumnDefinition Width="Auto"/><ColumnDefinition Width="124"/></Grid.ColumnDefinitions>
                      <StackPanel Margin="0,0,20,0"><TextBlock Text="{Binding Titel}" FontWeight="SemiBold"/><TextBlock Text="{Binding Text}" TextWrapping="Wrap" Foreground="#5C6370" Margin="0,2,0,0"/></StackPanel>
                      <Button Grid.Column="1" Content="{Binding AktionText}" Tag="{Binding Aktion}" Visibility="{Binding AktionSicht}" VerticalAlignment="Center" FontSize="12" Padding="10,4"/>
                      <Border Grid.Column="2" Background="{Binding Hell}" BorderBrush="{Binding Dunkel}" BorderThickness="1" CornerRadius="3" Padding="8,2" HorizontalAlignment="Right" VerticalAlignment="Center">
                        <TextBlock Text="{Binding Marke}" Foreground="{Binding Dunkel}" FontSize="11.5" FontWeight="Bold"/></Border>
                    </Grid></Border>
                </DataTemplate></ItemsControl.ItemTemplate></ItemsControl>
              </StackPanel></DataTemplate></ItemsControl.ItemTemplate></ItemsControl>
          </StackPanel></ScrollViewer>
      </TabItem>
      <TabItem Header="Programme"><DockPanel><TextBlock DockPanel.Dock="Top" Foreground="#5C6370" Margin="6,12,20,0" TextWrapping="Wrap" Text="Doppelklick öffnet die installierten Apps. Leere Spalte „Update“: winget kennt das Programm nicht, bitte von Hand prüfen."/><DataGrid x:Name="TabProgramme" Margin="0,6,20,0"><DataGrid.Columns>
        <DataGridTextColumn Header="Programm" Binding="{Binding Name}" Width="3*"/><DataGridTextColumn Header="Version" Binding="{Binding Version}" Width="1.3*"/>
        <DataGridTextColumn Header="Update" Binding="{Binding Update}" Width="1.2*"/><DataGridTextColumn Header="Installiert" Binding="{Binding Installiert}" SortMemberPath="Datum" Width="95"/>
        <DataGridTextColumn Header="MB" Binding="{Binding MB}" Width="60"/><DataGridTextColumn Header="Hersteller" Binding="{Binding Hersteller}" Width="1.6*"/><DataGridTextColumn Header="Hinweis" Binding="{Binding Hinweis}" Width="1.5*"/>
      </DataGrid.Columns></DataGrid></DockPanel></TabItem>
      <TabItem Header="Updates"><DockPanel>
        <DockPanel DockPanel.Dock="Top" Margin="6,12,20,0"><Button x:Name="Kopieren" DockPanel.Dock="Right" Content="Befehl kopieren" VerticalAlignment="Center"/>
          <TextBlock Foreground="#5C6370" TextWrapping="Wrap" VerticalAlignment="Center" Margin="0,0,16,0" Text="Vorschläge von winget. Ankreuzen, Befehl kopieren und in einem Terminal mit Administratorrechten einfügen. Von hier aus wird nichts installiert."/></DockPanel>
        <DataGrid x:Name="TabUpdates" Margin="0,6,20,0"><DataGrid.Columns>
        <DataGridTemplateColumn Width="36"><DataGridTemplateColumn.CellTemplate><DataTemplate><CheckBox IsChecked="{Binding An, Mode=OneWay}" Tag="{Binding}" AutomationProperties.Name="{Binding Name}" VerticalAlignment="Center"/></DataTemplate></DataGridTemplateColumn.CellTemplate></DataGridTemplateColumn>
        <DataGridTextColumn Header="Programm" Binding="{Binding Name}" Width="3*"/><DataGridTextColumn Header="Installiert" Binding="{Binding Ist}" Width="1.2*"/><DataGridTextColumn Header="Neu" Binding="{Binding Neu}" Width="1.2*"/>
        <DataGridTextColumn Header="winget-ID" Binding="{Binding Id}" Width="2*"/><DataGridTextColumn Header="Hinweis" Binding="{Binding Hinweis}" Width="1.7*"/>
      </DataGrid.Columns></DataGrid></DockPanel></TabItem>
      <TabItem Header="Browser"><DockPanel>
        <DockPanel DockPanel.Dock="Top" Margin="6,12,20,0"><Button x:Name="Einzelheiten" DockPanel.Dock="Right" Content="Einzelheiten zeigen" VerticalAlignment="Top"/>
          <TextBlock x:Name="BrowserText" Foreground="#5C6370" TextWrapping="Wrap" Margin="0,4,16,0" Text="Browser werden gelesen ..."/></DockPanel>
        <DataGrid x:Name="TabBrowser" Visibility="Hidden" Margin="0,6,20,0"><DataGrid.Columns>
        <DataGridTextColumn Header="Browser" Binding="{Binding Browser}" Width="80"/><DataGridTextColumn Header="Profil" Binding="{Binding Profil}" Width="1.3*"/><DataGridTextColumn Header="Art" Binding="{Binding Typ}" Width="125"/>
        <DataGridTextColumn Header="Name oder Adresse" Binding="{Binding Name}" Width="3*"/><DataGridTextColumn Header="Version" Binding="{Binding Version}" Width="1*"/><DataGridTextColumn Header="Hinweis" Binding="{Binding Hinweis}" Width="2.4*"/>
      </DataGrid.Columns></DataGrid></DockPanel></TabItem>
      <TabItem Header="Speicherplatz"><DockPanel><TextBlock DockPanel.Dock="Top" Foreground="#5C6370" Margin="6,12,20,0" TextWrapping="Wrap" Text="Doppelklick öffnet den Ordner im Explorer."/><DataGrid x:Name="TabOrdner" Margin="0,6,20,0"><DataGrid.Columns>
        <DataGridTextColumn Header="Ordner oder Datei" Binding="{Binding Pfad}" Width="3*"/><DataGridTextColumn Header="GB" Binding="{Binding GB}" SortMemberPath="Bytes" Width="80"/>
        <DataGridTemplateColumn Header="Anteil" Width="2*"><DataGridTemplateColumn.CellTemplate><DataTemplate><Border Height="12" Width="{Binding Breite}" HorizontalAlignment="Left" Background="#F5A524" CornerRadius="2"/></DataTemplate></DataGridTemplateColumn.CellTemplate></DataGridTemplateColumn>
      </DataGrid.Columns></DataGrid></DockPanel></TabItem>
      <TabItem Header="Notizen"><Grid Margin="6,12,28,16"><Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition/><RowDefinition Height="Auto"/><RowDefinition/></Grid.RowDefinitions>
        <TextBlock Text="Beobachtungen vor Ort" FontWeight="SemiBold" Margin="0,0,0,6"/>
        <TextBox x:Name="Notiz" Grid.Row="1" AcceptsReturn="True" TextWrapping="Wrap" VerticalScrollBarVisibility="Auto" Padding="8" BorderBrush="#C5CAD3" SpellCheck.IsEnabled="True" Language="de-DE"/>
        <TextBlock Text="Empfohlener nächster Schritt" Grid.Row="2" FontWeight="SemiBold" Margin="0,14,0,6"/>
        <TextBox x:Name="Schritt" Grid.Row="3" AcceptsReturn="True" TextWrapping="Wrap" VerticalScrollBarVisibility="Auto" Padding="8" BorderBrush="#C5CAD3" SpellCheck.IsEnabled="True" Language="de-DE"/>
      </Grid></TabItem>
      <TabItem Header="Vergleich"><DockPanel>
        <DockPanel DockPanel.Dock="Top" Margin="6,12,20,0"><ComboBox x:Name="Frueher" DockPanel.Dock="Right" Width="230" DisplayMemberPath="Text" AutomationProperties.Name="Früherer Bericht"/>
          <TextBlock x:Name="VergleichText" Foreground="#5C6370" TextWrapping="Wrap" VerticalAlignment="Center" Margin="0,0,16,0" Text="Erscheint, sobald die Analyse fertig ist."/></DockPanel>
        <DataGrid x:Name="TabVergleich" Margin="0,6,20,0"><DataGrid.Columns>
        <DataGridTextColumn Header="Was" Binding="{Binding Was}" Width="3*"/><DataGridTextColumn Header="Vorher" Binding="{Binding Vorher}" Width="1.2*"/><DataGridTextColumn Header="Nachher" Binding="{Binding Nachher}" Width="1.2*"/><DataGridTextColumn Header="Ergebnis" Binding="{Binding Urteil}" Width="1.2*"/>
      </DataGrid.Columns></DataGrid></DockPanel></TabItem>
      <TabItem Header="Technik"><DataGrid x:Name="TabDetails" Margin="0,10,20,0"><DataGrid.Columns>
        <DataGridTextColumn Header="Bereich" Binding="{Binding Gruppe}" Width="1.2*"/><DataGridTextColumn Header="Was" Binding="{Binding Name}" Width="1.6*"/><DataGridTextColumn Header="Wert" Binding="{Binding Wert}" Width="4*"/>
      </DataGrid.Columns></DataGrid></TabItem>
    </TabControl>
  </DockPanel>
</Window>
"@
$F = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $xaml))
$UI = @{}
foreach ($n in 'nKritisch', 'nPruefen', 'nOk', 'Kopf', 'Balken', 'Speichern', 'Kunde', 'Stand', 'Liste', 'Dringend', 'DringendTitel', 'DringendText', 'TabProgramme', 'TabUpdates', 'TabOrdner', 'TabDetails', 'Reiter', 'Kopieren', 'Urteil', 'UrteilTitel', 'UrteilText', 'TabBrowser', 'BrowserText', 'Einzelheiten', 'Notiz', 'Schritt', 'Frueher', 'VergleichText', 'TabVergleich') { $UI[$n] = $F.FindName($n) }

$Marken = @{
    ok        = @('IN ORDNUNG', '#E6F2EB', '#1F6B45'); pruefen = @('PRÜFEN', '#FBF3DF', '#8A5A00')
    kritisch  = @('KRITISCH', '#FBE5E3', '#B42318');   info    = @('INFO', '#F3F4F7', '#5C6370')
    unbekannt = @('OFFEN', '#F3F4F7', '#5C6370')
}
# Sprungziel nach Titelanfang, wenn die Prüfung selbst keins nennt
$Ziele = @(
    , @('Arbeitsspeicher', 'taskmgr.exe', 'Task-Manager')
    , @('Akku', 'ms-settings:powersleep', 'Energie')
    , @('Platz auf', 'ms-settings:storagesense', 'Speicher ansehen')
    , @('Zustand:', 'ms-settings:disksandvolumes', 'Datenträger')
    , @('Windows-Version', 'ms-settings:about', 'Info')
    , @('Letzter Neustart', 'ms-settings:powersleep', 'Energie')
    , @('Letztes Update', 'ms-settings:windowsupdate-history', 'Verlauf')
    , @('Ausstehende', 'ms-settings:windowsupdate', 'Windows Update')
    , @('Unerwünschte', 'ms-settings:appsfeatures', 'Installierte Apps')
    , @('Fernwartung', 'ms-settings:appsfeatures', 'Installierte Apps')
    , @('Virenschutz', 'windowsdefender:', 'Windows-Sicherheit')
    , @('Firewall', 'windowsdefender://network', 'Firewall')
    , @('Laufwerksverschlüsselung', 'control.exe|/name Microsoft.BitLockerDriveEncryption', 'BitLocker')
    , @('Datensicherung', 'ms-settings:backup', 'Sicherung')
    , @('Umleitungen', 'ms-settings:network-proxy', 'Proxy')
    , @('Startdauer', 'ms-settings:startupapps', 'Autostart')
    , @('Festplattenfehler', 'eventvwr.exe|/c:System', 'Ereignisse')
    , @('Hardwarefehler', 'eventvwr.exe|/c:System', 'Ereignisse')
    , @('Bluescreens', 'perfmon.exe|/rel', 'Zuverlässigkeit')
    , @('Programmabstürze', 'perfmon.exe|/rel', 'Zuverlässigkeit')
    , @('Geräte und Treiber', 'devmgmt.msc', 'Geräte-Manager')
)
$S = @{ Befunde = @(); Details = @(); Programme = @(); Updates = @(); Ordner = @(); Kennt = @(); Browser = @(); Fakten = @(); Fehler = @(); Vergleich = @(); Gesichert = ''; Fertig = $false; Beginn = Get-Date; Dauer = 0; Zeiten = @() }

# ---------- Prüfungen parallel starten ----------
$pool = [runspacefactory]::CreateRunspacePool(1, 6)
$pool.Open()
$nr = 0
$Jobs = @(foreach ($p in $Pruefungen) {
    $ps = [powershell]::Create(); $ps.RunspacePool = $pool
    $null = $ps.AddScript($Helfer.ToString() + "`n" + $p.Code.ToString())
    [pscustomobject]@{ Nr = $nr++; Name = $p.Name; Abschnitt = $p.Abschnitt; PS = $ps; Lauf = $ps.BeginInvoke(); Fertig = $false }
})
$UI.Balken.Maximum = $Jobs.Count

function Uebernehmen($Job, $Daten) {
    $i = 0
    foreach ($d in $Daten) {
        if (-not $d) { continue }
        switch ($d.Art) {
            'Befund' {
                $m = $Marken[$d.Status]
                if (-not $d.Aktion) { foreach ($z in $Ziele) { if ($d.Titel.StartsWith($z[0])) { $d.Aktion = $z[1]; $d.AktionText = $z[2]; break } } }
                $sicht = if ($d.Aktion) { 'Visible' } else { 'Collapsed' }
                $S.Befunde += [pscustomobject]@{ Abschnitt = $Job.Abschnitt; Rang = $Job.Nr * 100 + $i++; Titel = $d.Titel; Text = $d.Text; Status = $d.Status; Pruefung = $Job.Name
                    Marke = $m[0]; Hell = $m[1]; Dunkel = $m[2]; Aktion = $d.Aktion; AktionText = $d.AktionText; AktionSicht = $sicht; Zeiger = $(if ($d.Aktion) { 'Hand' } else { 'Arrow' }) }
            }
            'Detail' { $S.Details += $d | Select-Object *, @{ N = 'Rang'; E = { $Job.Nr } } }
            'Programm' { $S.Programme += $d }
            'Update' { $S.Updates += $d }
            'Browser' { $S.Browser += $d }
            'Fakt' { $S.Fakten += $d }
            'Kennt' { $S.Kennt += $d.Name }
            'Ordner' { $S.Ordner += $d }
            'Kopf' { $UI.Kopf.Text = $d.Text }
        }
    }
}
# Sort-Object in 5.1 ist nicht stabil, darum der laufende Index
function NachRang { $n = 0; $S.Details | Select-Object *, @{ N = 'Lfd'; E = { 0 } } | ForEach-Object { $_.Lfd = $n++; $_ } | Sort-Object Rang, Lfd }
function Zeichnen {
    $UI.Liste.ItemsSource = @(for ($a = 0; $a -lt $Abschnitte.Count; $a++) {
        $z = @($S.Befunde | Where-Object Abschnitt -eq $a | Sort-Object Rang)
        if ($z) { [pscustomobject]@{ Titel = $Abschnitte[$a]; Zeilen = $z } }
    })
    $UI.nKritisch.Text = @($S.Befunde | Where-Object Status -eq 'kritisch').Count
    $UI.nPruefen.Text = @($S.Befunde | Where-Object Status -eq 'pruefen').Count
    $UI.nOk.Text = @($S.Befunde | Where-Object Status -eq 'ok').Count
    $k = @($S.Befunde | Where-Object Status -eq 'kritisch' | Sort-Object Abschnitt, Rang)
    if ($k) { $UI.Dringend.Visibility = 'Visible'; $UI.DringendTitel.Text = "Zuerst angehen: $($k[0].Titel)"; $UI.DringendText.Text = $k[0].Text }

    # winget kürzt lange Namen mit Auslassungszeichen
    foreach ($p in $S.Programme) {
        foreach ($n in $S.Kennt) { $k = $n.TrimEnd([char]0x2026); if ($p.Name -eq $n -or ($k -ne $n -and $p.Name.StartsWith($k))) { $p.Update = 'aktuell'; break } }
        foreach ($u in $S.Updates) { $k = $u.Name.TrimEnd([char]0x2026); if ($p.Name -eq $u.Name -or ($k -ne $u.Name -and $p.Name.StartsWith($k))) { $p.Update = $u.Neu; break } }
    }
    $UI.TabUpdates.ItemsSource = @($S.Updates | Sort-Object @{ E = { $_.Hinweis -ne '' } }, Name)
    $UI.TabProgramme.ItemsSource = @($S.Programme | Sort-Object @{ E = { $_.Hinweis -eq '' } }, Name)
    $max = ($S.Ordner | Measure-Object Bytes -Maximum).Maximum
    $UI.TabOrdner.ItemsSource = @($S.Ordner | Where-Object Bytes -gt 50MB | Sort-Object Bytes -Descending | Select-Object -First 40 |
        ForEach-Object { [pscustomobject]@{ Pfad = $_.Pfad; Bytes = $_.Bytes; GB = '{0:N1}' -f ($_.Bytes / 1GB); Ziel = $_.Pfad -replace ' \(grob.*$'; Breite = [string][int][math]::Max(2, 260 * $_.Bytes / $max) } })
    $UI.TabDetails.ItemsSource = @(NachRang)
    if ($S.Browser) {
        $UI.BrowserText.Text = @($S.Browser | Group-Object Browser | ForEach-Object {
            $g = $_.Group; $z = { param($t) @($g | Where-Object Typ -eq $t).Count }
            "$($_.Name): $(& $z 'Erweiterung') Erweiterungen, $(& $z 'Benachrichtigung') Seiten mit Benachrichtigungen, $(& $z 'Startseite') Startseiten"
        }) -join "`n"
    } elseif ($Jobs | Where-Object { $_.Name -eq 'Browser' -and $_.Fertig }) { $UI.BrowserText.Text = 'Keine Erweiterungen, Benachrichtigungen oder festen Startseiten gefunden.' }
    $UI.TabBrowser.ItemsSource = @($S.Browser | Sort-Object Typ, @{ E = { $_.Hinweis -in '', 'bekannter Dienst', 'abgeschaltet' } }, Browser, Name)
}

# ---------- Vorher/Nachher ----------
# Der Stand steckt als JSON im Bericht, so liegt nur eine Datei auf dem Desktop
function Stand {
    [pscustomobject]@{ Fassung = 1; Zeit = $S.Beginn.ToString('s'); Fehler = @($S.Fehler)
        Werte = @($S.Fakten | Where-Object Besser | Select-Object Name, Wert, Besser, Einheit)
        Befunde = @($S.Befunde | Select-Object Titel, Status, Pruefung) }
}
function FruehereLaden {
    $liste = @(foreach ($d in Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter "IT-Kurzbefund_$($env:COMPUTERNAME)_*.html" -File -ErrorAction SilentlyContinue) {
        try {
            $m = [regex]::Match([IO.File]::ReadAllText($d.FullName), '(?s)<script type="application/json" id="messwerte">(.*?)</script>')
            if (-not $m.Success) { continue }
            $j = $m.Groups[1].Value | ConvertFrom-Json
            if ($j.Fassung -eq 1) { [pscustomobject]@{ Zeit = [datetime]$j.Zeit; Text = 'Bericht vom {0:dd.MM.yyyy, HH:mm}' -f [datetime]$j.Zeit; Stand = $j } }
        } catch { }
    }) | Sort-Object Zeit
    $liste = @($liste)
    $UI.Frueher.ItemsSource = @([pscustomobject]@{ Zeit = $null; Text = 'kein Vergleich'; Stand = $null }) + $liste
    # Vorbelegt ist der erste Bericht der letzten sieben Tage, also der Stand vor der Arbeit
    $wahl = $liste | Where-Object Zeit -gt (Get-Date).AddDays(-7) | Select-Object -First 1
    $UI.Frueher.SelectedItem = if ($wahl) { $wahl } else { $UI.Frueher.ItemsSource[0] }
    if (-not $liste) { $UI.VergleichText.Text = 'Auf dem Desktop liegt noch kein früherer Bericht. Jetzt speichern, nach der Arbeit das Werkzeug noch einmal starten.' }
}
function VergleichZeichnen {
    $w = $UI.Frueher.SelectedItem
    $S.Vergleich = @(if ($w -and $w.Stand) { Vergleiche $w.Stand (Stand) })
    $UI.TabVergleich.ItemsSource = @($S.Vergleich | Sort-Object @{ E = { @{ besser = 0; schlechter = 1; gleich = 2 }[$_.Urteil] } }, Was)
    if ($w -and $w.Stand) { $UI.VergleichText.Text = "$(@($S.Vergleich | Where-Object Urteil -eq 'besser').Count) Punkte besser, $(@($S.Vergleich | Where-Object Urteil -eq 'schlechter').Count) schlechter. Der Vergleich kommt mit in den Bericht." }
    elseif ($UI.Frueher.Items.Count -gt 1) { $UI.VergleichText.Text = 'Früheren Bericht wählen, um zu vergleichen.' }
}

# ---------- Bericht ----------
function Bericht {
    $e = { param($t) [Net.WebUtility]::HtmlEncode([string]$t) }
    $h = New-Object Text.StringBuilder
    $w = { param($t) $null = $h.AppendLine($t) }
    $datum = $S.Beginn.ToString('dd.MM.yyyy, HH:mm')
    & $w @"
<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>IT-Kurzbefund $(& $e $env:COMPUTERNAME)</title><style>
@page{size:A4;margin:16mm}*{box-sizing:border-box}body{font:14px/1.45 "Segoe UI",Lato,sans-serif;color:#1f2430;max-width:820px;margin:32px auto;padding:0 20px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #1f2430;padding-bottom:14px;font-size:21px}header svg{width:32px;height:32px}header span{color:#5c6370}header b:last-child{margin-left:auto;color:#5c6370}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 20px;margin:20px 0}dt{color:#5c6370}dd{margin:0}.hinweis,.schritt{background:#f3f4f7;border-radius:4px;padding:10px 14px;color:#5c6370;font-size:13px}
h2{font-size:17px;border-bottom:1px solid #1f2430;padding-bottom:6px;margin:20px 0 0;break-after:avoid}.z{display:flex;gap:20px;align-items:center;justify-content:space-between;border-bottom:1px solid #e6e8ec;padding:5px 0;break-inside:avoid}.z p{margin:1px 0 0;color:#5c6370}
.m{flex:none;font-size:11px;font-weight:700;border:1px solid;border-radius:3px;padding:2px 8px}.dringend{border-left:4px solid #b42318;padding:4px 14px;margin:24px 0;break-inside:avoid}.dringend p{margin:4px 0 0}.frei{white-space:pre-line;margin:8px 0 0}.schritt b{color:#1f2430}
.anhang{break-before:page}table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}th{text-align:left;color:#5c6370;font-weight:400}td,th{padding:3px 8px 3px 0;border-bottom:1px solid #e6e8ec;vertical-align:top;overflow-wrap:break-word}tr{break-inside:avoid}
footer{margin-top:32px;border-top:1px solid #e6e8ec;padding-top:8px;color:#5c6370;font-size:12px}</style></head><body>
<header><svg viewBox="0 0 100 100"><path fill="#1f2430" d="$LogoA"/><path fill="#f5a524" d="$LogoB"/></svg><div><b>Alexander Graf</b> <span>IT-Service</span></div><b>IT-Kurzbefund</b></header>
<dl>$(if ($UI.Kunde.Text.Trim()) { "<dt>Für</dt><dd><b>$(& $e $UI.Kunde.Text.Trim())</b></dd>" })<dt>Gerät</dt><dd>$(& $e $UI.Kopf.Text)</dd><dt>Rechnername</dt><dd>$(& $e $env:COMPUTERNAME)</dd><dt>Aufnahme am</dt><dd>$datum Uhr</dd></dl>
<div class="hinweis"><b>Automatische Momentaufnahme</b>, kein vollständiges Sicherheitsaudit. Grün bedeutet, dass zum Zeitpunkt der Aufnahme nichts auffiel, und ist keine Zusicherung für die Zukunft.</div>
"@
    $k = @($S.Befunde | Where-Object Status -eq 'kritisch' | Sort-Object Abschnitt, Rang)
    if ($k) { & $w "<div class=`"dringend`"><b>Zuerst angehen: $(& $e $k[0].Titel)</b><p>$(& $e $k[0].Text)</p></div>" }
    if ($S.Vergleich) {
        & $w "<h2>Vorher und nachher</h2>"
        $anders = @($UI.TabVergleich.ItemsSource | Where-Object Urteil -ne 'gleich')
        if ($anders) {
            & $w "<table><tr><th>Was</th><th style=`"width:22%`">$($UI.Frueher.SelectedItem.Zeit.ToString('dd.MM.yyyy, HH:mm'))</th><th style=`"width:22%`">$datum</th><th style=`"width:14%`">Ergebnis</th></tr>"
            foreach ($x in $anders) { & $w "<tr><td>$(& $e $x.Was)</td><td>$(& $e $x.Vorher)</td><td><b>$(& $e $x.Nachher)</b></td><td style=`"color:$(if ($x.Urteil -eq 'besser') { '#1f6b45' } else { '#b42318' })`">$($x.Urteil)</td></tr>" }
            & $w '</table>'
        } else { & $w '<p>Keine nennenswerten Änderungen.</p>' }
    }
    if ($UI.Notiz.Text.Trim()) { & $w "<h2>Beobachtungen vor Ort</h2><p class=`"frei`">$(& $e $UI.Notiz.Text.Trim())</p>" }
    for ($a = 0; $a -lt $Abschnitte.Count; $a++) {
        $z = @($S.Befunde | Where-Object Abschnitt -eq $a | Sort-Object Rang)
        if (-not $z) { continue }
        & $w "<h2>$($a + 1) · $(& $e $Abschnitte[$a])</h2>"
        foreach ($b in $z) { & $w "<div class=`"z`"><div><b>$(& $e $b.Titel)</b><p>$(& $e $b.Text)</p></div><span class=`"m`" style=`"color:$($b.Dunkel);background:$($b.Hell)`">$($b.Marke)</span></div>" }
    }
    if (-not ($S.Fakten | Where-Object { $_.Name -eq 'VM' -and $_.Wert })) { & $w "<h2>Lohnt sich das Gerät noch?</h2><p><b>$(& $e $UI.UrteilTitel.Text)</b><br>$(& $e $UI.UrteilText.Text)</p>" }
    if ($UI.Schritt.Text.Trim()) { & $w "<div class=`"schritt`" style=`"margin-top:24px;break-inside:avoid`"><b>Empfohlener nächster Schritt</b><p class=`"frei`" style=`"color:#1f2430`">$(& $e $UI.Schritt.Text.Trim())</p></div>" }
    & $w '<p class="schritt" style="margin-top:28px">Fragen dazu? Rufen Sie einfach an: <b>0179 1577763</b></p>'
    & $w '<section class="anhang"><header><b>Technischer Anhang</b></header>'
    foreach ($g in NachRang | Group-Object Gruppe | Sort-Object { $_.Group[0].Rang }) {
        & $w "<h2>$(& $e $g.Name)</h2><table>"
        foreach ($d in $g.Group) { & $w "<tr><td style=`"width:30%`">$(& $e $d.Name)</td><td>$(& $e $d.Wert)</td></tr>" }
        & $w '</table>'
    }
    & $w '<h2>Größte Ordner</h2><table>'
    foreach ($o in $UI.TabOrdner.ItemsSource | Select-Object -First 15) { & $w "<tr><td>$(& $e $o.Pfad)</td><td>$($o.GB) GB</td></tr>" }
    & $w '</table><h2>Installierte Programme</h2><table><tr><th>Programm</th><th style="width:17%">Version</th><th style="width:15%">Update auf</th><th style="width:80px">Installiert</th><th style="width:18%">Hinweis</th></tr>'
    foreach ($p in $S.Programme | Sort-Object Name) { & $w "<tr><td>$(& $e $p.Name)</td><td>$(& $e $p.Version)</td><td>$(& $e $p.Update)</td><td>$($p.Installiert)</td><td>$(& $e $p.Hinweis)</td></tr>" }
    & $w '</table></section><footer>Alexander Graf · IT-Service · Erlenstr. 5 · 91207 Lauf a.d. Pegnitz · 0179 1577763 · alexandergraf.de</footer>'
    # ConvertTo-Json schreibt spitze Klammern als \u003c, das Skript-Element kann also nicht vorzeitig enden
    & $w "<script type=`"application/json`" id=`"messwerte`">$(Stand | ConvertTo-Json -Depth 5 -Compress)</script></body></html>"

    $ziel = Join-Path ([Environment]::GetFolderPath('Desktop')) ('IT-Kurzbefund_{0}_{1:yyyy-MM-dd_HHmm}.html' -f $env:COMPUTERNAME, (Get-Date))
    [IO.File]::WriteAllText($ziel, $h.ToString(), (New-Object Text.UTF8Encoding $false))
    $ziel
}

# ---------- Ablauf ----------
$takt = New-Object Windows.Threading.DispatcherTimer
$takt.Interval = [timespan]::FromMilliseconds(150)
$takt.Add_Tick({
    $neu = $false
    $sek = ((Get-Date) - $S.Beginn).TotalSeconds
    foreach ($j in $Jobs | Where-Object { -not $_.Fertig }) {
        if ($j.Lauf.IsCompleted) {
            # Was vor einem Fehler schon ermittelt war, bleibt erhalten
            $daten = @(); $fehler = $null
            try { $daten = @($j.PS.EndInvoke($j.Lauf)) } catch { $fehler = $_.Exception.InnerException.Message; if (-not $fehler) { $fehler = $_.Exception.Message } }
            Uebernehmen $j $daten
            $j.PS.Dispose()
        } elseif ($sek -gt 180) { $fehler = 'Zeitlimit überschritten'; $null = $j.PS.BeginStop($null, $null) }
        else { continue }
        if ($fehler) {
            $S.Fehler += $j.Name
            Uebernehmen $j @([pscustomobject]@{ Art = 'Befund'; Titel = $j.Name; Status = 'unbekannt'; Text = 'Ließ sich nicht prüfen, Grund siehe Technik.'; Aktion = 'reiter:Technik'; AktionText = 'Technik' },
                             [pscustomobject]@{ Art = 'Detail'; Gruppe = 'Nicht geprüft'; Name = $j.Name; Wert = $fehler })
        }
        $S.Zeiten += '{0} {1:N0} s' -f $j.Name, $sek
        $j.Fertig = $true; $neu = $true
    }
    if ($neu) { Zeichnen }
    $offen = @($Jobs | Where-Object { -not $_.Fertig })
    $UI.Balken.Value = $Jobs.Count - $offen.Count
    if ($offen) { $UI.Stand.Text = "Prüfe noch: $(($offen | Select-Object -First 3 | ForEach-Object Name) -join ', ') ..." }
    else {
        $takt.Stop()
        $S.Details += [pscustomobject]@{ Art = 'Detail'; Gruppe = 'Analyse'; Rang = 99; Name = 'Fertig nach'; Wert = $S.Zeiten -join ', ' }
        $UI.TabDetails.ItemsSource = @(NachRang)
        $UI.Balken.Visibility = 'Collapsed'
        $f = @{}; foreach ($x in $S.Fakten) { $f[$x.Name] = $x.Wert }
        $e = Einschaetzung $f
        $UI.UrteilTitel.Text = $e.Titel; $UI.UrteilText.Text = $e.Text; $UI.Urteil.Visibility = 'Visible'
        FruehereLaden; VergleichZeichnen
        $UI.Stand.Text = 'Fertig nach {0:N0} Sekunden. Es wurde nichts verändert.' -f $sek
        $UI.Speichern.IsEnabled = $true
    }
})
$UI.Speichern.Add_Click({
    try { $ziel = Bericht; $S.Gesichert = $UI.Notiz.Text + $UI.Schritt.Text; $UI.Stand.Text = "Gespeichert: $ziel"; Start-Process explorer.exe "`"$ziel`"" }
    catch { $UI.Stand.Text = "Speichern ging nicht: $($_.Exception.Message)" }
})
# Ziele: "reiter:Name", "programm|argumente", eine Adresse oder ein Programm
function Springen($Ziel) {
    if (-not $Ziel) { return }
    if ($Ziel -like 'reiter:*') { $UI.Reiter.SelectedItem = $UI.Reiter.Items | Where-Object Header -eq $Ziel.Substring(7); return }
    $a = $Ziel -split '\|', 2
    try { if ($a.Count -eq 2) { Start-Process $a[0] $a[1] } else { Start-Process $a[0] }; $UI.Stand.Text = "Geöffnet: $($a[0])" }
    catch { $UI.Stand.Text = "Ließ sich nicht öffnen: $($a[0])" }
}
# Die ganze Zeile ist anklickbar, der Knopf darin ebenso
$UI.Liste.AddHandler([Windows.Controls.Primitives.ButtonBase]::ClickEvent, [Windows.RoutedEventHandler]{ param($sender, $ereignis) Springen ([string]$ereignis.OriginalSource.Tag) })
$UI.Liste.Add_MouseLeftButtonUp({ param($sender, $ereignis) Springen ([string]$ereignis.OriginalSource.DataContext.Aktion) })
$UI.TabProgramme.Add_MouseDoubleClick({ if ($UI.TabProgramme.SelectedItem) { Springen 'ms-settings:appsfeatures' } })
$UI.TabOrdner.Add_MouseDoubleClick({ $o = $UI.TabOrdner.SelectedItem; if ($o) { Springen "explorer.exe|/select,`"$($o.Ziel)`"" } })
$UI.TabUpdates.AddHandler([Windows.Controls.Primitives.ButtonBase]::ClickEvent, [Windows.RoutedEventHandler]{
    param($sender, $ereignis) $c = $ereignis.OriginalSource; if ($c -is [Windows.Controls.CheckBox]) { $c.Tag.An = [bool]$c.IsChecked } })
$UI.Einzelheiten.Add_Click({
    $auf = $UI.TabBrowser.Visibility -ne 'Visible'
    $UI.TabBrowser.Visibility = if ($auf) { 'Visible' } else { 'Hidden' }
    $UI.Einzelheiten.Content = if ($auf) { 'Einzelheiten verbergen' } else { 'Einzelheiten zeigen' }
    if ($auf) { $UI.Stand.Text = 'Doppelklick kopiert die Adresse der Browser-Einstellung. Die Liste kommt nicht in den Bericht.' }
})
$UI.TabBrowser.Add_MouseDoubleClick({
    $o = $UI.TabBrowser.SelectedItem; if (-not $o) { return }
    try { [Windows.Clipboard]::SetText($o.Adresse); $UI.Stand.Text = "Kopiert, in $($o.Browser) einfügen: $($o.Adresse)" } catch { $UI.Stand.Text = "In $($o.Browser) öffnen: $($o.Adresse)" }
})
$UI.Frueher.Add_SelectionChanged({ VergleichZeichnen })
$F.Add_Closing({
    param($sender, $ereignis)
    if (($UI.Notiz.Text + $UI.Schritt.Text).Trim() -and ($UI.Notiz.Text + $UI.Schritt.Text) -ne $S.Gesichert) {
        $a = [Windows.MessageBox]::Show($F, 'Die Notizen stehen noch in keinem Bericht. Trotzdem schließen?', 'Schnellanalyse', 'YesNo', 'Warning', 'No')
        if ($a -ne 'Yes') { $ereignis.Cancel = $true }
    }
})
$UI.Kopieren.Add_Click({
    $ids = @($S.Updates | Where-Object An | ForEach-Object { "'$($_.Id)'" })
    if (-not $ids) { $UI.Stand.Text = 'Kein Programm angekreuzt.'; return }
    try { [Windows.Clipboard]::SetText("$($ids -join ',') | ForEach-Object { winget upgrade --id `$_ --exact --accept-source-agreements --accept-package-agreements }"); $UI.Stand.Text = "Befehl für $($ids.Count) Programme kopiert." }
    catch { $UI.Stand.Text = 'Die Zwischenablage ist gerade belegt, bitte noch einmal.' }
})
$F.Add_ContentRendered({ $F.Topmost = $true; $null = $F.Activate(); $F.Topmost = $false; $takt.Start() })
$null = $F.ShowDialog()
$takt.Stop()
$null = $pool.BeginClose($null, $null)
}
