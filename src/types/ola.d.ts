declare module 'ola' {
  export interface OlaObject<T extends Record<string, number>> {
    set(values: Partial<T>, time?: number): T;
    value: T;
  }
  function Ola<T extends Record<string, number>>(values: T, time?: number): OlaObject<T>;
  function Ola(value: number, time?: number): { set(next: number, time?: number): number; value: number };
  export default Ola;
}
