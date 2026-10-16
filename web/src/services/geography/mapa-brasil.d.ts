declare module 'mapa-brasil' {
  type Unit = { codIbge: number; nomUnidade: string };
  type Options = {
    unidade?: string; regiao?: 'federacao' | 'municipio'; dataPath: string;
    defaultFillColor: string; defaultStrokeColor: string;
    unidadeData: Promise<{ codIbge: number; fillColor: string }[]>;
    dataFileLoader: (json: boolean, path: string) => Promise<unknown>;
    onClick: (unit: Unit) => void;
    onDrawComplete: (element: HTMLElement, units: Record<string, string>[]) => void;
  };
  export default function draw(element: HTMLElement, options: Options): void;
}
