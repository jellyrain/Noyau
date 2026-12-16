import { platform } from '@rain-noyau/core/dist/artifact';
export { platform, productVersion, readPackage, sha256 } from '@rain-noyau/core/dist/artifact';

export type Format = 'zip' | 'exe' | 'tar.gz';
export interface DesktopTarget {
  product: string;
  format: Format;
  portable?: boolean;
}

export function fileName({ product, format }: DesktopTarget, version: string) {
  return `${product}-${version}-desktop-${platform}-${process.arch}.${format}`;
}
