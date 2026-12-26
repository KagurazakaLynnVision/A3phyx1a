import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react';
import { copyTextSafe } from '../lib/clipboard';

interface Props {
  resetKey: string;
  onGoHome: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ApexStudio ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null, copied: false });
    }
  }

  private handleCopyError = async () => {
    const err = this.state.error;
    if (!err) return;
    const text = `${err.name}: ${err.message}${err.stack ? `\n${err.stack.split('\n').slice(0, 6).join('\n')}` : ''}`;
    if (await copyTextSafe(text)) {
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 1800);
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="gemini-surface mx-auto my-8 max-w-lg rounded-3xl p-7 text-center">
        <div
          className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
        >
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          当前页面出了点小问题
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
          不会影响你的本地备份和战绩数据。点下面按钮即可恢复，若反复出现可以把这句话反馈给开发者：
        </p>
        <p className="mt-3 rounded-xl bg-[var(--bg-card-subtle)] px-3 py-2 font-mono text-[11px] break-all text-[var(--text-secondary)]">
          {this.state.error.message || '未知渲染异常'}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <button
            type="button"
            onClick={() => this.setState({ error: null, copied: false })}
            className="liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重试当前页
          </button>
          <button
            type="button"
            onClick={() => void this.handleCopyError()}
            className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium"
          >
            {this.state.copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {this.state.copied ? '已复制报错' : '复制报错信息'}
          </button>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null, copied: false });
              this.props.onGoHome();
            }}
            className="liquid-glass-btn cursor-pointer rounded-xl px-4 py-2 text-xs font-medium"
          >
            返回主页
          </button>
        </div>
      </div>
    );
  }
}
