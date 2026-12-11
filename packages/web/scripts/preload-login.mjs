/**
 * The login screen is code-split to keep it off the signed-in startup path. First-time visitors would
 * otherwise wait for the entry bundle to run before even requesting it, so the shell preloads the
 * chunk in parallel when no session is stored. Same storage key as `session.createStore` in core.
 */
export function preloadLogin() {
  return {
    name: "preload-login-chunk",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        const login = Object.values(bundle ?? {}).find((chunk) => chunk.type === "chunk" && chunk.name === "LoginPage");
        if (!login) return html;
        // Its shared static imports too, or they would be discovered only after the chunk is parsed.
        const modules = [login.fileName, ...login.imports.filter((file) => !bundle[file]?.isEntry)];
        // Vite waits for lazy CSS before showing the screen. Preload it alongside
        // the login modules only for visitors without a saved session.
        const styles = new Set(modules.flatMap(file => [...(bundle[file]?.viteMetadata?.importedCss ?? [])]));
        const files = [...modules, ...styles].map(file => `/${file}`);
        const script = `<script>try{if(!localStorage.getItem("juet.portal.session.v1")){${JSON.stringify(files)}.forEach(function(h){var l=document.createElement("link");if(h.endsWith(".css")){l.rel="preload";l.as="style";l.crossOrigin=""}else{l.rel="modulepreload"}l.href=h;document.head.appendChild(l)})}}catch(e){}</script>`;
        return html.replace("</head>", `${script}\n  </head>`);
      },
    },
  };
}
