' Busan city hall legislative notice - local collector, silent launcher (Task Scheduler, every 30 min)
Set sh = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.Run "cmd /c cd /d """ & root & """ && node local\citylaw-local.mjs >> local\citylaw-local.log 2>&1", 0, False
