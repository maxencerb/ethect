// The packages of the site ship components as source, and `tsc` reads them with ours. These are
// the modules they import that exist only while Astro builds.
declare module "virtual:starlight/*";
declare module "virtual:astro-expressive-code/*";

declare module "virtual:starlight/user-config" {
  const config: import("@astrojs/starlight/types").StarlightConfig;
  export default config;
}
