# 定时巡查（Windows）

用「任务计划程序」每天跑一次检测 + 通知，**不要**把 `--apply` 放进无人值守任务：
改完配置要重启 DSH，这个决定留给人。

## 1. 写一个任务入口脚本

`%USERPROFILE%\.dsh\bin\dsh-model-watch-task.ps1`：

```powershell
$ErrorActionPreference = 'Continue'
# Windows PowerShell 5.1 默认按 ANSI 解码子进程输出，中文会变乱码
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$logDir = Join-Path $env:USERPROFILE '.dsh\model-watch'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'task.log'

"[{0}] start" -f (Get-Date -Format 's') | Out-File -FilePath $log -Append -Encoding utf8
& npx --yes dsh-model-watch --notify --to ou_xxxxxxxxxxxxxxxx 2>&1 |
  Out-File -FilePath $log -Append -Encoding utf8
"[{0}] exit={1}" -f (Get-Date -Format 's'), $LASTEXITCODE | Out-File -FilePath $log -Append -Encoding utf8
```

## 2. 注册

```powershell
schtasks /Create /TN "dsh-model-watch" /SC DAILY /ST 09:00 /F `
  /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%USERPROFILE%\.dsh\bin\dsh-model-watch-task.ps1\""
```

想「错过也补跑」，用 PowerShell 注册并打开 `StartWhenAvailable`：

```powershell
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File \"$env:USERPROFILE\.dsh\bin\dsh-model-watch-task.ps1\""
$trigger = New-ScheduledTaskTrigger -Daily -At '09:00'
$set     = New-ScheduledTaskSettingsSet -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'dsh-model-watch' -Action $action -Trigger $trigger `
  -Settings $set -Force
```

## 3. 验证

```powershell
Start-ScheduledTask -TaskName 'dsh-model-watch'
Get-ScheduledTaskInfo -TaskName 'dsh-model-watch' | Select-Object LastTaskResult, NextRunTime
Get-Content "$env:USERPROFILE\.dsh\model-watch\task.log" -Tail 20
```

`LastTaskResult` 为 `0` 或 `2` 都算正常（`2` 表示发现了新模型）。
