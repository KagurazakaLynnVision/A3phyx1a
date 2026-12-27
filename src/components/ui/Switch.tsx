import { GlassSwitch, type GlassSwitchProps } from '../liquid-glass/glass-switch';

export type SwitchProps = Omit<GlassSwitchProps, 'alwaysGlass'>;

export function Switch(props: SwitchProps) {
  return <GlassSwitch {...props} />;
}
