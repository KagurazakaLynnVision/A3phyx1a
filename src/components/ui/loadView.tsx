import { useEffect, useState, type ComponentType } from 'react';

// Commit a locally bundled view when its module resolves. A late import belongs
// to its original mount and must not replace a newer navigation.
export function loadView<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  return function View(props: P) {
    const [Component, setComponent] = useState(() => ready);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Component || failed) return;
      let disposed = false;
      loading ??= load();
      loading.then(view => {
        ready = view;
        if (!disposed) setComponent(() => view);
      }, () => {
        loading = undefined;
        if (!disposed) setFailed(true);
      });
      return () => { disposed = true; };
    }, [Component, failed]);
    if (Component) return <Component {...props} />;
    if (failed) return <div role="alert" className="gemini-surface rounded-2xl p-5">
      模块加载失败。<button className="underline" onClick={() => setFailed(false)}>重试</button>
    </div>;
    return <div className="view-loading h-48 p-5 text-sm text-[var(--text-muted)]" role="status">正在加载模块…</div>;
  };
}
