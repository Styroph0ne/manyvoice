/** The app may only run its own code. It can talk to any server, because that is how the network works. */
export const APP_POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; worker-src 'self'; "
  + "img-src http: https: data: blob:; media-src http: https: blob:; connect-src http: https: ws: wss:; base-uri 'none'; form-action 'none'";
