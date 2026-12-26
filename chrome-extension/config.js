/**
 * Default web app address. In the chrome-extension/ folder (load unpacked for
 * local development) it is a dev server on localhost; `npm run
 * package:extension` writes the store copy with the production address.
 * Users can change it under Settings → Web app address.
 */
globalThis.TAILR_CONFIG = {
  defaultAppUrl: "http://localhost:3000",
};
