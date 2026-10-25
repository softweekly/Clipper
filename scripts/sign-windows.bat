@echo off
rem Wrapper for PowerShell signing script so Tauri can pass the file path
rem as the first batch argument (%1), which works reliably on Windows.
powershell.exe -ExecutionPolicy Bypass -File "%~dp0sign-windows.ps1" -Path "%~1"
