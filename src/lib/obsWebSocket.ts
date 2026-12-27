// obs-websocket v5 JSON, RPC 1. No credentials are persisted.
async function sha256Base64(input: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('OBS 认证需要支持 Web Crypto 的安全上下文');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

export async function obsAuthentication(password: string, salt: string, challenge: string) {
  const secret = await sha256Base64(password + salt);
  return sha256Base64(secret + challenge);
}

export type RequestName = 'GetVersion' | 'GetSceneList' | 'GetStreamStatus' | 'SetCurrentProgramScene' | 'CreateInput';
type Replies = {
  GetVersion: { obsVersion: string };
  GetSceneList: { currentProgramSceneName: string; scenes: { sceneName: string }[] };
  GetStreamStatus: { outputActive: boolean; outputReconnecting?: boolean };
  SetCurrentProgramScene: void;
  CreateInput: { sceneItemId: number };
};

export function obsRequest(requestType: RequestName, requestId: string, requestData = {}) {
  return { op: 6, d: { requestType, requestId, requestData } };
}

export function browserInput(sceneName: string, inputName: string, path: string) {
  const local = path.trim().replace(/\\/g, '/');
  if (!/^(?:[a-z]:\/|\/(?!\/)).+\.html?$/i.test(local) || /[\x00-\x1f]/.test(local)) {
    throw new Error('请输入 OBS 所在电脑的本地 HTML 绝对路径');
  }
  const url = 'file://' + (local.startsWith('/') ? '' : '/') +
    local.split('/').map((part, i) => i === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/');
  if (!sceneName || !inputName.trim()) throw new Error('请确认当前场景和来源名称');
  return {
    sceneName, inputName: inputName.trim(), inputKind: 'browser_source', sceneItemEnabled: true,
    inputSettings: { is_local_file: true, local_file: path.trim(), url, width: 800, height: 800 },
  };
}

type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void; timeout: ReturnType<typeof setTimeout> };

export class ObsWebSocket {
  private socket?: WebSocket;
  private pending = new Map<string, Pending>();
  private nextId = 0;
  private ready = false;
  private abort?: (error: Error) => void;

  connect(host: string, port: number, password: string, disconnected: (reason: string) => void): Promise<void> {
    this.close();
    const address = host.trim();
    if (!/^(?:[a-z0-9.-]+|\[[a-f\d:]+\])$/i.test(address) || !Number.isInteger(port) || port < 1 || port > 65535) {
      return Promise.reject(new Error('请检查 OBS 主机和端口'));
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${address}:${port}`, 'obswebsocket.json');
      this.socket = ws;
      const timeout = setTimeout(() => fail(new Error('OBS 握手超时')), 8000);
      const fail = (error: Error) => {
        if (this.socket !== ws) return;
        clearTimeout(timeout);
        const connected = this.ready;
        this.ready = false;
        this.socket = undefined;
        this.abort = undefined;
        ws.close();
        for (const item of this.pending.values()) {
          clearTimeout(item.timeout);
          item.reject(error);
        }
        this.pending.clear();
        if (connected) disconnected(error.message);
        else reject(error);
      };
      this.abort = fail;
      ws.onerror = () => fail(new Error('无法连接 OBS，请检查 WebSocket 服务和地址'));
      ws.onclose = e => fail(new Error(e.code === 4009 ? 'OBS 密码错误' : `OBS 连接关闭（${e.code}）`));
      let identifying = false;
      ws.onmessage = async event => {
        if (ws !== this.socket) return;
        try {
          const { op, d } = JSON.parse(event.data);
          if (op === 0 && !identifying) {
            if (d.rpcVersion < 1) throw new Error('需要 obs-websocket v5');
            const auth = d.authentication;
            const authentication = auth ? await obsAuthentication(password, auth.salt, auth.challenge) : undefined;
            password = '';
            if (this.socket !== ws) return;
            identifying = true;
            ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0, authentication } }));
          } else if (op === 2 && identifying) {
            clearTimeout(timeout);
            this.ready = true;
            resolve();
          } else if (op === 7) {
            const item = this.pending.get(d.requestId);
            if (!item) return;
            const status = d.requestStatus;
            if (status?.result) item.resolve(d.responseData);
            else item.reject(new Error(`${d.requestType} (${status?.code}) ${status?.comment ?? '请求失败'}`));
            clearTimeout(item.timeout);
            this.pending.delete(d.requestId);
          }
        } catch (err) { fail(err instanceof Error ? err : new Error('OBS 响应格式错误')); }
      };
    });
  }

  request<K extends RequestName>(type: K, data = {}): Promise<Replies[K]> {
    const ws = this.socket;
    if (!ws || !this.ready) return Promise.reject(new Error('请先连接 OBS'));
    const id = String(++this.nextId);
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify(obsRequest(type, id, data));
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${type} 请求超时`));
      }, 8000);
      this.pending.set(id, { resolve, reject, timeout });
      try { ws.send(payload); } catch (err) {
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.abort?.(new Error('OBS 已断开'));
  }
}
