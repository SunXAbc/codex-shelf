Option Explicit
Dim shell, fso, root, node, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
shell.CurrentDirectory = root
node = "node.exe"
If fso.FileExists(root & "\scripts\node-path.txt") Then
  Dim stream
  Set stream = fso.OpenTextFile(root & "\scripts\node-path.txt", 1)
  node = Trim(stream.ReadAll)
  stream.Close
  If Not fso.FileExists(node) Then node = "node.exe"
End If
command = Chr(34) & node & Chr(34) & " " & Chr(34) & root & "\server.cjs" & Chr(34) & " --open"
On Error Resume Next
shell.Run command, 0, False
If Err.Number <> 0 Then MsgBox "Unable to start. Install Node.js 20+ and run node server.cjs --open in this project.", 48, "Codex Shelf"
