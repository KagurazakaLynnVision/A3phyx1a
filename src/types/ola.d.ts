declare module 'ola' {
  export type OlaObject<T extends Record<string, number>> = T & {
    set(values: Partial<T>, time?: number): void;
  };
  function Ola<T extends Record<string, number>>(values: T, time?: number): OlaObject<T>;
  function Ola(value: number, time?: number): { set(next: number, time?: number): void; value: number };
  export default Ola;
}
