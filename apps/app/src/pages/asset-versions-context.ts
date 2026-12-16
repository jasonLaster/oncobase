import { createContext } from "react";

/** Asset hashes for the page being read (P11): its body's, then the manifest's. */
export const AssetVersionsContext = createContext<ReadonlyMap<string, string>>(new Map());
