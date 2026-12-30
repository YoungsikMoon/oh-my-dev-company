declare module 'virtual:omdc-notices' {
  export type Dependency = {
    kind: string;
    name: string;
    version: string;
    license: string;
    url: string;
    texts: number[];
  };
  export const packages: Dependency[];
  export const scope: string[];
  export const locations: [number, number][];
  export const loaders: (() => Promise<{ default: string[] }>)[];
}
