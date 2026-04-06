export type Session = {
  id: string;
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
  authType?: "password" | "privateKey";
  useTmux?: boolean;
  tmuxSession?: string;
  // For SFTP (MVP). In real life you'd store secrets in OS keychain.
  password?: string;
  jumpPassword?: string;
  privateKey?: string;
  sftpIdentityFile?: string;
};

export type Tab = {
  id: string;
  title: string;
  layout?: "mux" | "split";
  panes: { ptyId: string; title: string; sessionId?: string }[];
};

/** Сохранённые команды для вставки в терминал (локально). */
export type SavedCommand = { id: string; title: string; body: string; group?: string };

