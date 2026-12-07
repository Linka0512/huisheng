; 会声 Windows 安装程序（Inno Setup 6）
; 编译：ISCC /DAppVersion=0.3.0 /DSrc=<解压好的程序文件夹> /O<输出目录> installer\huisheng.iss
; 安装包本身只有几 MB：程序文件 + 安装向导。运行环境（Python、PyTorch 等）在安装时由 app\install.ps1 联网装好，
; 识别模型第一次启动时下载。数据都在 {app}\data，升级不动，卸载时问要不要删。

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef Src
  #define Src ".."
#endif

[Setup]
AppId={{45C62AF7-FB79-44AB-9DE7-E85DD88194ED}
AppName=会声
AppVersion={#AppVersion}
AppVerName=会声 {#AppVersion}
AppPublisher=Linka0512
AppPublisherURL=https://github.com/Linka0512/huisheng
AppSupportURL=https://github.com/Linka0512/huisheng/issues
AppUpdatesURL=https://github.com/Linka0512/huisheng/releases
DefaultDirName={sd}\huisheng
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
; 安装时要跑 uv：它的下载缓存用到目录链接，开着 RedirectionGuard 会被系统挡住（os error 448）。
; 本安装程序不要管理员权限，关掉它不涉及提权。
RedirectionGuard=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=huisheng-v{#AppVersion}-windows-setup
SetupIconFile={#Src}\app\web\icon.ico
UninstallDisplayIcon={app}\app\web\icon.ico
UninstallDisplayName=会声
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no

[Languages]
Name: "zh"; MessagesFile: "ChineseSimplified.isl"

[CustomMessages]
zh.EnvRunning=正在安装运行环境（Python、PyTorch 等）。第一次大约 10–30 分钟，看网速；会弹出一个窗口显示进度，请不要关掉它…
zh.EnvFailed=运行环境没有装好（多半是网络问题）。%n%n程序文件已经装好了，可以稍后双击安装目录里的「安装.bat」重试，已下载的部分不会重复下载。
zh.BadPath=安装路径里不能有中文或空格（识别模型的组件不支持），请换一个，例如 C:\huisheng 或 D:\huisheng。
zh.AppRunning=会声正在运行。请先关掉会声（录音中的话先停止），再继续安装。
zh.DelData=要同时删除你的会议录音、声纹、想法、设置和识别模型吗？%n%n这些都在：%1%n%n选「否」会保留，以后重新安装还能接着用。
zh.Launch=启动会声

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#Src}\*"; DestDir: "{app}"; Excludes: "*.command,install.sh"; Flags: recursesubdirs createallsubdirs ignoreversion

[InstallDelete]
Type: filesandordirs; Name: "{app}\app\__pycache__"

[Icons]
Name: "{autoprograms}\会声"; Filename: "{app}\.venv\Scripts\pythonw.exe"; Parameters: """{app}\app\main.py"""; WorkingDir: "{app}"; IconFilename: "{app}\app\web\icon.ico"
Name: "{autodesktop}\会声"; Filename: "{app}\.venv\Scripts\pythonw.exe"; Parameters: """{app}\app\main.py"""; WorkingDir: "{app}"; IconFilename: "{app}\app\web\icon.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\.venv\Scripts\pythonw.exe"; Parameters: """{app}\app\main.py"""; WorkingDir: "{app}"; Description: "{cm:Launch}"; Flags: postinstall nowait skipifsilent; Check: EnvReady

[Code]
var
  EnvOK: Boolean;

function IsCleanPath(P: String): Boolean;
var
  I: Integer;
begin
  Result := True;
  for I := 1 to Length(P) do
    if (Ord(P[I]) > 126) or (P[I] = ' ') then
    begin
      Result := False;
      Exit;
    end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and not IsCleanPath(WizardDirValue) then
  begin
    MsgBox(CustomMessage('BadPath'), mbError, MB_OK);
    Result := False;
  end;
end;

{ 会声在运行时，环境里的文件被占用，更新会失败 }
function AppIsRunning(Dir: String): Boolean;
var
  Code: Integer;
begin
  Result := False;
  if not DirExists(Dir + '\.venv') then Exit;
  if Exec('powershell.exe', '-NoProfile -Command "if (Get-Process | ?{ $_.Path -like ''' + Dir + '\.venv\*'' }) { exit 1 } else { exit 0 }"',
          '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Result := (Code = 1);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if AppIsRunning(WizardDirValue) then
    Result := CustomMessage('AppRunning');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    WizardForm.StatusLabel.Caption := CustomMessage('EnvRunning');
    WizardForm.ProgressGauge.Style := npbstMarquee;
    EnvOK := Exec('powershell.exe',
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\app\install.ps1') + '" -Installer',
      ExpandConstant('{app}'), SW_SHOW, ewWaitUntilTerminated, Code) and (Code = 0);
    WizardForm.ProgressGauge.Style := npbstNormal;
    if not EnvOK and not WizardSilent then
      MsgBox(CustomMessage('EnvFailed'), mbError, MB_OK);
  end;
end;

function EnvReady: Boolean;
begin
  Result := EnvOK and FileExists(ExpandConstant('{app}\.venv\Scripts\pythonw.exe'));
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  if AppIsRunning(ExpandConstant('{app}')) then
  begin
    MsgBox(CustomMessage('AppRunning'), mbError, MB_OK);
    Result := False;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Data: String;
begin
  if CurUninstallStep = usUninstall then
  begin
    { 运行环境是安装后才装的，卸载程序不认识它，手动删掉 }
    DelTree(ExpandConstant('{app}\.venv'), True, True, True);
    DelTree(ExpandConstant('{app}\app\__pycache__'), True, True, True);
    Data := ExpandConstant('{app}\data');
    if DirExists(Data) and not UninstallSilent then
      if MsgBox(FmtMessage(CustomMessage('DelData'), [Data]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(Data, True, True, True);
  end;
end;
