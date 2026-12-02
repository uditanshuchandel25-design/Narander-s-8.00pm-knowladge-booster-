' Silent Windows Task Scheduler launcher for BM INTEL 8:00 PM IST Auto-Sync (zero popup window)
Dim shell, fso, scriptDir, nodeExe, syncScript, cmd, exitCode
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = "C:\Program Files\nodejs\node.exe"
If Not fso.FileExists(nodeExe) Then nodeExe = "node.exe"
syncScript = scriptDir & "\auto-sync-8pm.mjs"

Dim extraArgs, i
extraArgs = ""
For i = 0 To WScript.Arguments.Count - 1
  extraArgs = extraArgs & " """ & WScript.Arguments(i) & """"
Next

cmd = """" & nodeExe & """ """ & syncScript & """" & extraArgs
exitCode = shell.Run(cmd, 0, True)
WScript.Quit exitCode
