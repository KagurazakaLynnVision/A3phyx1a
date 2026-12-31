import {
  BatteryFull, Calculator, Crosshair, Database, Gauge, Gift, Grid3X3, Home, Keyboard, Map as MapIcon,
  Megaphone, MousePointerClick, Music, Newspaper, Radio, Server, SlidersHorizontal, Smartphone,
  Sparkles, Terminal, TrendingUp, Trophy, Volume2, Zap, Gamepad2, type LucideIcon,
} from 'lucide-react';
import type { GroupId, RouteTab, ToolId } from './navigation';

export const GROUP_ICONS: Record<GroupId, LucideIcon> = {
  home: Home, game: Gamepad2, system: Zap, stats: TrendingUp, range: MapIcon, pro: Database, news: Newspaper, tools: Sparkles,
};
export const ROUTE_ICONS: Record<RouteTab, LucideIcon> = {
  home: Home, video: SlidersHorizontal, launch: Terminal, keybinds: Keyboard, system: Zap, stats: TrendingUp,
  maps: MapIcon, r5: Server, prodb: Database, matches: Trophy, news: Newspaper, tools: Sparkles,
};
export const TOOL_ICONS: Record<ToolId, LucideIcon> = {
  heirloom: Gift, metals: Calculator, sensitivity: Crosshair, battery: BatteryFull, mouse: MousePointerClick,
  crosshair: Crosshair, schulte: Grid3X3, autoduck: Volume2, soundboard: Music, decibel: Gauge,
  bolin: Megaphone, stream: Radio, death: Smartphone,
};
