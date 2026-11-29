@ECHO off
REM Windows shim for fake-claude.js (same shape as an npm .cmd shim, so the runner starts it with node)
SET dp0=%~dp0
node "%dp0%\fake-claude.js" %*
