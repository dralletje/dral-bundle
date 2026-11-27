interface ResolveContext {
    conditions: string[];
    importAttributes: Record<string, string>;
    parentURL?: string;
}
interface LoadContext {
    conditions: string[];
    importAttributes: Record<string, string>;
    format?: string;
}
export declare function resolve(specifier: string, context: ResolveContext, nextResolve: Function): Promise<any>;
export declare function load(url: string, context: LoadContext, nextLoad: Function): Promise<any>;
export {};
