export type JumpProxyConfig = {
  host: string;
  port?: number;
  user?: string;
  identityFile?: string;
  password?: string;
  keyPassphrase?: string;
  linkedSessionId?: string;
  authType?: "password" | "key" | "agent";
};

export type LocalForwardConfig = {
  localPort: string;
  remoteHost: string;
  remotePort: string;
};

export type UserIdentity = {
  id: string;
  name: string;
  username: string;
  password?: string;
  identityFile?: string;
};

export type Session = {
  id: string;
  kind?: string;
  rdpAutoTypePassword?: boolean;
  name: string;
  group?: string;
  subgroup?: string;
  host: string;
  port?: number;
  user?: string;
  identityFile?: string;
  jumpIdentityFile?: string;
  jumpEnabled?: boolean;
  forwardX11?: boolean;
  forwardX11Trusted?: boolean;
  jumpProxy?: string; // ssh -J user@host[:port]
  localForwards?: string; // ssh -L, comma/newline separated
  dynamicForward?: string;
  forwardAgent?: boolean;
  serverAliveInterval?: number;
  serverAliveCountMax?: number;
  globalServerAliveInterval?: number;
  jumpProxies?: JumpProxyConfig[];
  localForwardsList?: LocalForwardConfig[];
  authType?: "password" | "privateKey" | "agent";
  keyPassphrase?: string;
  useTmux?: boolean;
  tmuxSession?: string;
  // For SFTP (MVP). In real life you'd store secrets in OS keychain.
  password?: string;
  domain?: string;
  sharedFolder?: string;
  rdpClientMode?: "auto" | "embedded" | "native";
  jumpPassword?: string;
  privateKey?: string;
  sftpIdentityFile?: string;
  isTemplate?: boolean;
};

export type SplitNode = {
  type: "split";
  direction: "horizontal" | "vertical";
  ratio: number; // 0.0 to 1.0 (e.g. 0.5)
  a: SplitNode | { type: "pane"; ptyId: string };
  b: SplitNode | { type: "pane"; ptyId: string };
};

export type TabPane = {
  ptyId: string;
  title: string;
  sessionId?: string;
  exited?: boolean;
  ignoreBroadcast?: boolean;
  kind?: "terminal" | "vnc" | "spice" | "rdp" | "sftp";
  session?: Session;
  spiceConfig?: any;
  spiceFilePath?: string;
  spiceNativeCommand?: string;
  spiceNativeError?: string;
  spiceLaunchedNative?: boolean;
  rdpConfig?: any;
  rdpFilePath?: string;
  rdpNativeCommand?: string;
  rdpNativeError?: string;
  rdpLaunchedNative?: boolean;
};

export type Tab = {
  id: string;
  title: string;
  workspaceId?: string;
  layout?: "mux" | "split";
  layoutTree?: SplitNode | { type: "pane"; ptyId: string };
  panes: TabPane[];
  broadcast?: boolean;
};

/** Сохранённые команды для вставки в терминал (локально). */
export type SavedCommand = { id: string; title: string; body: string; group?: string };

/** Сохранённое рабочее пространство (набор серверов для совместного открытия). */
export type Workspace = {
  id: string;
  name: string;
  description?: string;
  sessionIds: string[];
  layout?: "split" | "mux" | "grid" | "vertical";
  gridCols?: number;
};
