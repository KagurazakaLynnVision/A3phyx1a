import { TOOL_GROUPS, TOOLS, type ToolId } from '../config/navigation';
import { TOOL_ICONS } from '../config/navIcons';
import { tabIndexForKey } from './fx/tabs';
import './ToolPicker.css';

const toolIds = TOOL_GROUPS.flatMap(group => group.tools);

export function ToolPicker({ value, onChange }: { value: ToolId; onChange: (tool: ToolId) => void }) {
  return (
    <nav className="tool-picker gemini-surface" aria-label="工具箱">
      {TOOL_GROUPS.map(group => (
        <div key={group.label} role="group" aria-label={group.label} className="tool-picker-row">
          <span className="tool-picker-title" aria-hidden="true">{group.label}</span>
          <div className="tool-picker-items">
            {group.tools.map(id => {
              const Icon = TOOL_ICONS[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={id === value ? 'true' : undefined}
                  onClick={() => onChange(id)}
                  onKeyDown={event => {
                    if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
                    const next = tabIndexForKey(event.key, toolIds.indexOf(id), toolIds.length);
                    if (next === null) return;
                    event.preventDefault();
                    event.currentTarget.closest('nav')?.querySelectorAll('button')[next]?.focus();
                    onChange(toolIds[next]);
                  }}
                >
                  <Icon size={14} aria-hidden="true" />
                  {TOOLS[id].label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
