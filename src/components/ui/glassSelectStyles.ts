import type { StylesConfig } from 'react-select';

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

/**
 * Shared Liquid Glass react-select styles bound to app CSS variables.
 * Automatically tracks light/dark mode and user accent color.
 */
export function buildGlassSelectStyles<IsMulti extends boolean = false>(
  minWidth = 200,
): StylesConfig<SelectOption, IsMulti> {
  return {
    container: (base) => ({
      ...base,
      minWidth,
      fontSize: '0.75rem',
    }),
    control: (base, state) => ({
      ...base,
      minHeight: 32,
      borderRadius: '0.75rem',
      backgroundColor: 'var(--bg-input)',
      borderColor: state.isFocused ? 'var(--accent)' : 'var(--border-subtle)',
      boxShadow: 'none',
      cursor: 'pointer',
      '&:hover': { borderColor: 'var(--border-strong)' },
    }),
    valueContainer: (base) => ({
      ...base,
      padding: '0 0.65rem',
    }),
    input: (base) => ({
      ...base,
      color: 'var(--text-primary)',
      margin: 0,
      padding: 0,
    }),
    singleValue: (base) => ({
      ...base,
      color: 'var(--text-primary)',
    }),
    placeholder: (base) => ({
      ...base,
      color: 'var(--text-muted)',
    }),
    multiValue: (base) => ({
      ...base,
      borderRadius: '9999px',
      backgroundColor: 'var(--accent-soft)',
    }),
    multiValueLabel: (base) => ({
      ...base,
      color: 'var(--accent-text)',
      fontSize: '0.68rem',
      fontWeight: 600,
      padding: '1px 6px',
    }),
    multiValueRemove: (base) => ({
      ...base,
      color: 'var(--accent-text)',
      borderRadius: '0 9999px 9999px 0',
      '&:hover': { backgroundColor: 'var(--bg-hover)', color: 'var(--text-primary)' },
    }),
    dropdownIndicator: (base) => ({
      ...base,
      color: 'var(--text-muted)',
      padding: '4px 6px',
      '&:hover': { color: 'var(--text-primary)' },
    }),
    clearIndicator: (base) => ({
      ...base,
      color: 'var(--text-muted)',
      padding: '4px',
      '&:hover': { color: 'var(--text-primary)' },
    }),
    indicatorSeparator: () => ({ display: 'none' }),
    menuPortal: (base) => ({ ...base, zIndex: 110 }),
    menu: (base) => ({
      ...base,
      marginTop: 6,
      borderRadius: '0.9rem',
      overflow: 'hidden',
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-strong)',
      backdropFilter: 'blur(24px)',
      WebkitBackdropFilter: 'blur(24px)',
      boxShadow: 'var(--glass-shadow)',
    }),
    menuList: (base) => ({
      ...base,
      padding: 4,
      maxHeight: 260,
    }),
    option: (base, state) => ({
      ...base,
      borderRadius: '0.55rem',
      padding: '6px 10px',
      fontSize: '0.73rem',
      cursor: 'pointer',
      backgroundColor: state.isSelected
        ? 'var(--accent)'
        : state.isFocused
          ? 'var(--accent-soft)'
          : 'transparent',
      color: state.isSelected
        ? 'var(--accent-fg)'
        : state.isFocused
          ? 'var(--accent-text)'
          : 'var(--text-primary)',
    }),
    noOptionsMessage: (base) => ({
      ...base,
      color: 'var(--text-muted)',
      fontSize: '0.72rem',
    }),
  };
}
