import { glob } from 'glob';
import { basename, posix, relative } from 'node:path';

/**
 * Files main, bin and exports point at, as paths relative to the package
 * (e.g. "./tsconfig.json" becomes "tsconfig.json").
 */
function referencedFiles(packageJson: any): Set<string> {
  const paths: string[] = [];
  if (typeof packageJson.main === 'string') {
    paths.push(packageJson.main);
  }
  if (typeof packageJson.bin === 'string') {
    paths.push(packageJson.bin);
  } else if (typeof packageJson.bin === 'object' && packageJson.bin !== null) {
    paths.push(...Object.values(packageJson.bin).filter((v): v is string => typeof v === 'string'));
  }
  const collectExports = (value: unknown): void => {
    if (typeof value === 'string') {
      paths.push(value);
    } else if (typeof value === 'object' && value !== null) {
      for (const nested of Object.values(value)) {
        collectExports(nested);
      }
    }
  };
  collectExports(packageJson.exports);
  return new Set(paths.map((path) => posix.normalize(path)));
}

/**
 * Discover all files in the package directory that should be processed
 */
export async function discoverFiles(packageDir: string, outDir: string, packageJson: any): Promise<string[]> {
  // Determine glob patterns based on packageJson.files field
  let patterns: string[] = ['**/*'];
  const alwaysIncludePatterns: string[] = [];
  
  if (packageJson.files && Array.isArray(packageJson.files)) {
    // Use files field patterns
    patterns = packageJson.files.map((pattern: string) => {
      // If pattern doesn't contain glob characters, treat it as a directory
      if (!pattern.includes('*') && !pattern.includes('?') && !pattern.includes('[')) {
        return pattern + '/**';
      }
      return pattern;
    });
    
    // Always include README, LICENSE, CHANGELOG (npm always includes these)
    alwaysIncludePatterns.push('README*', 'LICENSE*', 'CHANGELOG*', 'readme*', 'license*', 'changelog*');
    
    // Always include files referenced by main, bin, and exports
    if (packageJson.main) {
      alwaysIncludePatterns.push(packageJson.main);
    }
    if (packageJson.bin) {
      if (typeof packageJson.bin === 'string') {
        alwaysIncludePatterns.push(packageJson.bin);
      } else if (typeof packageJson.bin === 'object') {
        alwaysIncludePatterns.push(...Object.values(packageJson.bin) as string[]);
      }
    }
    if (packageJson.exports) {
      if (typeof packageJson.exports === 'string') {
        alwaysIncludePatterns.push(packageJson.exports);
      } else if (typeof packageJson.exports === 'object') {
        const collectExports = (obj: any): string[] => {
          const result: string[] = [];
          for (const key in obj) {
            const value = obj[key];
            if (typeof value === 'string') {
              result.push(value);
            } else if (typeof value === 'object' && value !== null) {
              result.push(...collectExports(value));
            }
          }
          return result;
        };
        alwaysIncludePatterns.push(...collectExports(packageJson.exports));
      }
    }
  }
  
  // Glob with the determined patterns
  const files = await glob(patterns, {
    cwd: packageDir,
    dot: false,
    nodir: true,
  });
  
  // Also glob always-include patterns
  let alwaysIncludeFiles: string[] = [];
  if (alwaysIncludePatterns.length > 0) {
    alwaysIncludeFiles = await glob(alwaysIncludePatterns, {
      cwd: packageDir,
      dot: false,
      nodir: true,
    });
  }
  
  // Combine and deduplicate
  const allFiles = Array.from(new Set([...files, ...alwaysIncludeFiles]));
  const referenced = referencedFiles(packageJson);

  // Filter out files we don't want to process
  const filtered = allFiles.filter((file) => {
    // Exclude node_modules
    if (file.startsWith('node_modules/')) return false;
    
    // Exclude .git
    if (file.startsWith('.git/')) return false;
    
    // Exclude the outDir itself
    const relativeOutDir = relative(packageDir, outDir);
    if (relativeOutDir && file.startsWith(relativeOutDir + '/')) return false;
    if (relativeOutDir && file === relativeOutDir) return false;
    
    // Exclude package-lock.json
    if (file === 'package-lock.json') return false;
    
    // Exclude package.json (handled separately by rewritePackageJson)
    if (file === 'package.json') return false;

    // Exclude tsconfig files: they configure the build, and the output is
    // already compiled. Keep one only when main/bin/exports point at it, as a
    // package that shares its tsconfig does.
    if (/^tsconfig(\..+)?\.json$/.test(basename(file)) && !referenced.has(file)) return false;

    return true;
  });
  
  return filtered;
}
