@echo off
setlocal
set "DESK_ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if not exist "%DESK_ADB%" set "DESK_ADB=%ProgramFiles(x86)%\Android\android-sdk\platform-tools\adb.exe"
if not exist "%DESK_ADB%" set "DESK_ADB=adb.exe"
set "DESK_APK=%~dp0..\..\..\..\..\release\android\LesDesk-0.1.18-preview.apk"
"%DESK_ADB%" -d get-state || goto error
"%DESK_ADB%" -d install -r "%DESK_APK%" || goto error
"%DESK_ADB%" -d reverse tcp:5177 tcp:5177 || goto error
"%DESK_ADB%" -d shell am start -n app.lesdesk.oa.preview/.DeskActivity || goto error
echo LesDesk is ready. The USB server address is http://127.0.0.1:5177
pause
exit /b 0
:error
echo Connect one Android phone, enable USB debugging and accept the prompt on the phone.
pause
exit /b 1
