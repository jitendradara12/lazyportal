/** A decorative campus at dusk. The narrow masthead crops the foreground. */
export function Campus() {
  return (
    <svg className="campus" viewBox="0 0 720 460" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="horizon" x2="0" y2="1">
          <stop stopColor="#ffc5bb" stopOpacity="0" />
          <stop offset=".65" stopColor="#ffceb5" />
        </linearGradient>
        <pattern id="windows" width="32" height="41" patternUnits="userSpaceOnUse">
          <path fill="#524e91" d="M6 0h18v27H6z"/>
          <path stroke="#a997d6" strokeWidth="2" d="M15 0v27M6 8h18"/>
          <path stroke="#ffddbb" strokeWidth="3" d="M4 28h22"/>
        </pattern>
        <g id="wing">
          <path fill="#e5add1" d="M92 192h256v160H92z"/>
          <path fill="url(#windows)" d="M96 205h250v123H96z"/>
          {[190, 235, 276, 317].map(y => <path key={y} fill="#fff0d2" d={`M84 ${y}h264v6H84z`}/>)}
          {[102, 267].map(x => <g key={x} transform={`translate(${x},0)`}>
            <path fill="#ffc9bd" d="M0 178h46v166H0z"/>
            <path fill="#7063aa" d="M7 194h32v130H7z"/>
            <path stroke="#eaaac0" strokeWidth="5" d="M17 194v130M29 194v130"/>
            <path fill="#ffebc9" d="M-4 174h54v9H-4z"/>
          </g>)}
        </g>
        <g id="tree">
          <path d="M0 0q-27 3-30-18-29-4-22-30-11-19 13-29-7-28 20-29 13-24 36-9 24-2 22 23 27 8 17 33 16 22-5 32-4 30-51 27" fill="currentColor"/>
          <path d="M-4 30l3-75-27-29 28 22 4-43 2 57 30-27L6-32l3 62" fill="#282960" opacity=".65"/>
        </g>
      </defs>
      <path fill="url(#horizon)" d="M0 0h720v360H0z"/>
      <circle cx="505" cy="148" r="85" fill="#fff1c9"/>
      <path fill="#fff5e8" opacity=".58" d="M0 131h186l-78-7q-14-18-36-9-22-33-72-6m720 62H478l102-8q18-16 43-9 24-35 65-12l32-5M183 71h120l-45-6q-14-14-34 0z"/>
      <g fill="none" stroke="#504779" strokeWidth="3" strokeLinecap="round">
        <path d="M148 78q11-2 17 7 4-12 16-13m12 29q7-2 12 4 2-8 10-9m-95 9q6 0 10 5 2-7 8-8"/>
      </g>
      <path fill="#ad91c9" d="M0 202l53-30 51 12 57-24 91 29 45-8 79 15 42-21 55 13 135-47 42 19 70-28v215H0"/>
      <use href="#wing"/><use href="#wing" transform="translate(720) scale(-1 1)"/>
      <path fill="#7a68ab" d="M306 159h108v192H306z"/>
      <path fill="#ffcebc" d="M318 99h84v240h-84z"/>
      <path fill="#645897" d="M326 91q0-25 34-43 34 18 34 43z"/>
      <path fill="#a881b2" d="M326 91q0-25 34-43-14 19-14 43z"/>
      <path stroke="#52477f" strokeWidth="3" d="M360 51V28"/>
      <path fill="#fff0ce" d="M312 89h96v10h-96zm-6 72h108v9H306z"/>
      <circle cx="360" cy="130" r="24" fill="#fff2d6" stroke="#675692" strokeWidth="5"/>
      <path stroke="#534784" strokeWidth="4" strokeLinecap="round" fill="none" d="M360 116v14l10 5"/>
      <path fill="#534784" d="M331 302V207a29 29 0 0 1 58 0v95"/>
      <path stroke="#b691bf" strokeWidth="4" d="M345 190v90m15-98v98m15-90v90"/>
      <path fill="#37366e" d="M304 278h112v69H304z"/>
      {[301, 333, 375, 407].map(x => <rect key={x} x={x} y="278" width="12" height="64" fill="#f9b8b7"/>)}
      <path fill="#ffe5be" d="M288 272h144v12H288zm8 68h128v6H296zm-9 9h146v6H287z"/>
      <path fill="#7662ac" d="M0 334h720v126H0z"/>
      <path fill="#f0b3be" d="M280 357h160l211 103H69z"/>
      <path fill="#ac83b7" d="M0 380l337-21-99 101H0zm720 0l-337-21 99 101h238"/>
      {[0, 1].map(side => <g key={side} transform={side ? "translate(720) scale(-1 1)" : undefined}>
        <use href="#tree" color="#8472bb" transform="translate(182 329) scale(.88)"/>
        <use href="#tree" color="#61559d" transform="translate(235 337) scale(.56)"/>
        <use href="#tree" color="#51488f" transform="translate(95 335) scale(1.45)"/>
        <use href="#tree" color="#363672" transform="translate(-8 328) scale(1.96)"/>
        <path fill="#363672" d="M0 359q36-45 80-21 40-40 67 6 34-18 52 6l85 8L0 410"/>
        <path fill="#252953" d="M0 344q53-15 64 30 43-21 69 11 83-10 111 9L134 460H0"/>
      </g>)}
    </svg>
  );
}
