// Start the requested screen alongside the entry bundle. Match by source path
// because the marks section and the shared marks helpers have the same name.
const screens = {
  login: "pages/LoginPage",
  marks: "sections/marks",
  exams: "sections/exams",
  calendar: "pages/AcademicCalendarPage",
  more: "pages/MorePage",
};

export function preloadLogin() {
  let base = "/";
  return {
    configResolved(config) { base = config.base; },
    name: "preload-initial-screen",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle }) {
        const chunks = Object.values(bundle ?? {}).filter(file => file.type === "chunk");
        const files = {};
        for (const [id, source] of Object.entries(screens)) {
          const screen = chunks.find(chunk => chunk.facadeModuleId?.endsWith(`/src/${source}.tsx`));
          if (!screen) continue;
          // Collect the full static dependency tree so nested shared chunks
          // start alongside the screen even on browsers without recursive preload.
          const modules = [screen.fileName];
          for (const file of modules) {
            for (const dependency of bundle[file].imports) {
              if (bundle[dependency]?.type === "chunk" && !bundle[dependency].isEntry && !modules.includes(dependency)) {
                modules.push(dependency);
              }
            }
          }
          const styles = new Set(modules.flatMap(file => [...(bundle[file]?.viteMetadata?.importedCss ?? [])]));
          files[id] = [...modules, ...styles];
        }
        // Absolute URLs mark sign-in assets as required for offline
        // startup. Tab filenames stay relative so data saver skips optional screens.
        const login = (files.login ?? []).map(file => base + file);
        delete files.login;
        const script = `<script>try{
          const tabs=${JSON.stringify(files)}, params=new URLSearchParams(location.search);
          const tab=params.get("tab")||(["marks","cgpa"].includes(params.get("mode"))?"marks":location.hash.slice(1));
          let signedIn;
          try{signedIn=localStorage.getItem("juet.portal.session.v1")}catch(e){}
          const files=signedIn?[]:${JSON.stringify(login)};
          if(signedIn||location.hash==="#calendar"){
            const screen=tabs[signedIn?tab:"calendar"];
            if(Array.isArray(screen)) files.push(...screen.map(file=>${JSON.stringify(base)}+file));
          }
          new Set(files).forEach(h=>{
            const l=document.createElement("link");
            if(h.endsWith(".css")){l.rel="preload";l.as="style";l.crossOrigin=""}else{l.rel="modulepreload"}
            l.href=h;document.head.appendChild(l)
          })
        }catch(e){}</script>`;
        // A preceding stylesheet would block this script until its download finishes.
        return html.replace('<link rel="stylesheet"', `${script}\n    <link rel="stylesheet"`);
      },
    },
  };
}
