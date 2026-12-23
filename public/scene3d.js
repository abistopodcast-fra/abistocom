// Animations 3D de l'écran principal : moteur WebGL2 sans bibliothèque.
// Les mêmes barres du son servent à toutes les scènes : cercle autour du vinyle, onde du buzz, décor de la réponse, escalier du classement.
// Scene3D.create(canvas, étiquettes, options) renvoie null si l'écran ne sait pas faire : le jeu garde alors ses animations 2D.
window.Scene3D = { create(cv, box, { level = 2, calm = false, onOff = () => {} } = {}) {
const gl = cv.getContext('webgl2', { antialias: level > 0, alpha: false, failIfMajorPerformanceCaveat: level > 0, powerPreference: 'high-performance' });
if (!gl) return null;
const TAU = Math.PI * 2, N = 72, NC = 260, MAX = 12;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, k) => a + (b - a) * k;
const out3 = (x) => 1 - (1 - clamp(x)) ** 3;
const back = (x) => { x = clamp(x) - 1; return 1 + 2.4 * x ** 3 + 1.4 * x * x; };
const bounce = (x) => { x = clamp(x); if (x < 1 / 2.75) return 7.5625 * x * x; if (x < 2 / 2.75) return 7.5625 * (x -= 1.5 / 2.75) * x + .75; if (x < 2.5 / 2.75) return 7.5625 * (x -= 2.25 / 2.75) * x + .9375; return 7.5625 * (x -= 2.625 / 2.75) * x + .984375; };
const hex = (h) => (/^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) : [.55, .36, .96]);
const PAL = ['#ff3d81', '#8b5cf6', '#22d3ee', '#8b5cf6'].map(hex);
const pal = (x) => { x = ((x % 1) + 1) % 1 * 4; const i = Math.floor(x); return PAL[i].map((v, k) => mix(v, PAL[(i + 1) % 4][k], x - i)); };

// ---------- Matrices (colonnes)
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const persp = (f, a, n, z) => { const t = 1 / Math.tan(f / 2); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (z + n) / (n - z), -1, 0, 0, 2 * z * n / (n - z), 0]); };
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const look = (e, t) => { const z = norm(e.map((v, i) => v - t[i])), x = norm(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]); };
const model = (p, rx, ry, rz, s) => {
  const [a, b, c, d, e, f] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  const X = new Float32Array([1, 0, 0, 0, 0, a, b, 0, 0, -b, a, 0, 0, 0, 0, 1]), Y = new Float32Array([c, 0, -d, 0, 0, 1, 0, 0, d, 0, c, 0, 0, 0, 0, 1]);
  const Z = new Float32Array([e, f, 0, 0, -f, e, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), S = new Float32Array([s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]);
  const m = mul(mul(mul(Y, X), Z), S); m[12] = p[0]; m[13] = p[1]; m[14] = p[2]; return m;
};

// ---------- Programmes
const prog = (vs, fs) => {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, '#version 300 es\nprecision highp float;\n' + s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u };
};
const pBg = prog(`out vec2 q;void main(){q=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;gl_Position=vec4(q,.9999,1.);}`,
`in vec2 q;out vec4 o;uniform float T,A;uniform vec3 C;void main(){vec2 p=q*vec2(A,1.);float a=length(p-vec2(sin(T*.13)*1.1-.7,.75+.2*sin(T*.2))),b=length(p-vec2(1.+.4*cos(T*.11),.1)),c=length(p-vec2(.2*sin(T*.17),-.9));
vec3 k=vec3(.027,.016,.059);k+=C*.3*exp(-a*a*1.5)+vec3(.55,.36,.96)*.2*exp(-b*b*1.3)+vec3(.13,.83,.93)*.1*exp(-c*c*1.4);k+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/200.;o=vec4(k,1.);}`);
const pBox = prog(`layout(location=0)in vec3 v;layout(location=1)in vec3 n;layout(location=2)in vec3 iP;layout(location=3)in vec3 iS;layout(location=4)in vec2 iR;layout(location=5)in vec4 iC;
uniform mat4 VP;uniform float M;out vec3 w,nn,l;out vec4 c;vec3 r(vec3 p){float a=cos(iR.y),b=sin(iR.y);p=vec3(p.x,a*p.y-b*p.z,b*p.y+a*p.z);a=cos(iR.x);b=sin(iR.x);return vec3(a*p.x+b*p.z,p.y,-b*p.x+a*p.z);}
void main(){l=v;w=r(v*iS)+iP;nn=r(n);c=iC;vec3 q=w;q.y*=M;gl_Position=VP*vec4(q,1.);}`,
`in vec3 w,nn,l;in vec4 c;out vec4 o;uniform vec3 E;uniform float M;void main(){if(M<0.&&w.y<0.)discard;vec3 n=normalize(nn),V=normalize(E-w),L=normalize(vec3(.4,1.,.7));float d=max(dot(n,L),0.),s=pow(max(dot(n,normalize(L+V)),0.),40.),f=pow(1.-abs(dot(n,V)),3.);
float h=l.y+.5;vec3 k=c.rgb*(.22+.62*d+c.a*(.15+.85*h*h))+s*.5+f*c.rgb*.5;o=vec4(k,1.);}`);
const pDisc = prog(`layout(location=0)in vec3 v;layout(location=1)in vec3 n;uniform mat4 VP,W;uniform float M;out vec3 w,nn;out vec2 l;void main(){l=v.xy*2.;w=(W*vec4(v,1.)).xyz;nn=mat3(W)*n;vec3 q=w;q.y*=M;gl_Position=VP*vec4(q,1.);}`,
`in vec3 w,nn;in vec2 l;out vec4 o;uniform vec3 E,C;uniform float M,G,A,R,S,Z,J;uniform mat4 W;uniform sampler2D F,B,K;vec2 rot(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x-s*p.y,s*p.x+c*p.y);}
void main(){if(M<0.&&w.y<0.)discard;float r=length(l);if(r>1.||r<.018*(1.-A))discard;vec3 n=normalize(nn),V=normalize(E-w),L=normalize(vec3(.4,1.,.7)),H=normalize(L+V);bool fr=dot(n,V)>0.;vec2 u=rot(l,S);
vec2 q=l/r;vec3 T=normalize(mat3(W)*vec3(-q.y,q.x,0.));float th=dot(T,H),s=pow(sqrt(max(0.,1.-th*th)),90.),g=r*170.,fw=fwidth(g),gr=mix(sin(g)*.5+.5,.5,clamp(fw*.5,0.,1.));
float a=atan(l.y,l.x);vec3 k=mix(vec3(1.,.24,.5),mix(vec3(.55,.36,.96),vec3(.13,.83,.93),.5+.5*sin(a)),smoothstep(0.,.9,.5+.5*cos(a)));k*=.85+.15*step(.3,abs(r-.25)*20.);
vec2 t=u/R*.5;vec3 im=fr?texture(F,vec2(t.x+.5,.5-t.y)).rgb:texture(B,vec2(.5-t.x,.5-t.y)).rgb;k=mix(k,im,A);
float bd=smoothstep(.006,0.,abs(r-.74))*(1.-J)+smoothstep(.006,0.,abs(r-R-.03));vec3 v=vec3(.018,.014,.03)+.03*gr+s*(.35+.65*gr)*mix(vec3(1.),C,.55)*(1.-bd*.6)*(1.-.45*J)+C*smoothstep(.95,1.,r)*.6;
if(fr&&J>0.){vec2 y=rot(u,Z);v=mix(v,vec3(.97,.95,1.),texture(K,vec2(y.x*.5+.5,.5-y.y*.5)).a*J);}
float e=fwidth(r);k=mix(k,v,smoothstep(R-e,R+e,r));o=vec4(k+C*G*.35*(1.-r*.6),1.);}`);
const pFlat = prog(`uniform mat4 VP;uniform vec3 P;uniform vec2 S;uniform float K;uniform vec3 X,Y;out vec2 q;out vec3 w;void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;w=P+X*q.x*S.x+Y*q.y*S.y;gl_Position=VP*vec4(w,1.);}`,
`in vec2 q;in vec3 w;out vec4 o;uniform vec3 C;uniform float K,A,R;void main(){float d=length(q);if(K<.5){float g=exp(-d*d*9.);vec3 k=vec3(.03,.018,.06)+C*g*.22;float ring=R>0.?exp(-pow((length(w.xz)-R)*2.2,2.))*A:0.;o=vec4(k+C*ring,mix(.8,0.,smoothstep(.55,1.,d)));}else{float g=pow(max(0.,1.-d),2.4);o=vec4(C*g*A,0.);}}`);

// Personnages : tout le corps est fait de capsules (deux boules reliées), la tête porte le visage ou la photo
const pCap = prog(`layout(location=0)in vec4 v;layout(location=1)in vec4 iA;layout(location=2)in vec4 iB;layout(location=3)in vec3 iC;uniform mat4 VP;uniform float M;out vec3 w,n,c;
void main(){vec3 d=iB.xyz-iA.xyz;float L=length(d);vec3 Y=L>1e-4?d/L:vec3(0.,1.,0.),X=normalize(cross(Y,abs(Y.z)<.9?vec3(0.,0.,1.):vec3(1.,0.,0.))),Z=cross(X,Y);n=X*v.x+Y*v.y+Z*v.z;w=mix(iA.xyz,iB.xyz,v.w)+n*mix(iA.w,iB.w,v.w);c=iC;vec3 q=w;q.y*=M;gl_Position=VP*vec4(q,1.);}`,
`in vec3 w,n,c;out vec4 o;uniform vec3 E;uniform float M;void main(){if(M<0.&&w.y<0.)discard;vec3 N=normalize(n),V=normalize(E-w),L=normalize(vec3(.4,1.,.9));float d=dot(N,L)*.5+.5,s=pow(max(dot(N,normalize(L+V)),0.),45.),f=pow(1.-max(dot(N,V),0.),3.);o=vec4(c*(.42+.68*d*d)+s*.15+f*c*.3,1.);}`);
const pHead = prog(`layout(location=0)in vec4 v;uniform mat4 VP,W;uniform float M;out vec3 w,n,l;void main(){l=v.xyz;w=(W*vec4(l,1.)).xyz;n=mat3(W)*l;vec3 q=w;q.y*=M;gl_Position=VP*vec4(q,1.);}`,
`in vec3 w,n,l;out vec4 o;uniform vec3 E,B;uniform float M,K,J;uniform sampler2D F;void main(){if(M<0.&&w.y<0.)discard;vec3 c=B;if(K>.5){bool fr=l.y>.46+.1*sin(l.x*8.+1.)-.25*abs(l.x),bk=l.z<-.02&&l.y>(J>.5?-.95:-.45);if(!fr&&!bk)discard;}else{c=mix(B,texture(F,vec2(l.x*.5+.5,.5-l.y*.5)).rgb,smoothstep(.02,.25,l.z));}
vec3 N=normalize(n),V=normalize(E-w),L=normalize(vec3(.4,1.,.9));float d=dot(N,L)*.5+.5,s=pow(max(dot(N,normalize(L+V)),0.),45.),f=pow(1.-max(dot(N,V),0.),3.);o=vec4(c*(.42+.68*d*d)+s*.15+f*c*.3,1.);}`);

const pHand = prog(`layout(location=0)in vec3 v;layout(location=1)in vec3 n;uniform mat4 VP,W;uniform float M;out vec3 w,nn,l;void main(){l=v;w=(W*vec4(v,1.)).xyz;nn=mat3(W)*n;vec3 q=w;q.y*=M;gl_Position=VP*vec4(q,1.);}`,
`in vec3 w,nn,l;out vec4 o;uniform vec3 E,B;uniform float M;uniform vec4 N;void main(){if(M<0.&&w.y<0.)discard;vec3 n=normalize(nn),V=normalize(E-w),L=normalize(vec3(.4,1.,.9));vec3 c=B;
if(N.z>0.&&l.z<0.){vec2 q=(l.xy-N.xy)/N.zw;float e=pow(pow(abs(q.x),2.6)+pow(abs(q.y),2.6),1./2.6);c=mix(c,mix(B,vec3(1.,.88,.86),.55),1.-smoothstep(.85,1.,e));}
float d=dot(n,L)*.5+.5,s=pow(max(dot(n,normalize(L+V)),0.),45.),f=pow(1.-max(dot(n,V),0.),3.);o=vec4(c*(.42+.68*d*d)+s*.15+f*c*.3,1.);}`);

// ---------- Cube
const cube = []; for (let a = 0; a < 3; a++) for (const s of [-1, 1]) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { const p = [0, 0, 0], n = [0, 0, 0]; p[a] = s / 2; p[(a + 1) % 3] = i / 2; p[(a + 2) % 3] = j / 2; n[a] = s; cube.push(...p, ...n); }
const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cube), gl.STATIC_DRAW);
const geo = () => { gl.bindBuffer(gl.ARRAY_BUFFER, vb); for (const [l, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); } };
const vaoOne = gl.createVertexArray(); gl.bindVertexArray(vaoOne); geo();
const vaoMany = gl.createVertexArray(); gl.bindVertexArray(vaoMany); geo();
const inst = new Float32Array((N + NC) * 12), ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
[[2, 3, 0], [3, 3, 12], [4, 2, 24], [5, 4, 32]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 48, o); gl.vertexAttribDivisor(l, 1); });
const vaoNone = gl.createVertexArray();
// Boule coupée à l'équateur (w = 0 en bas, 1 en haut) : sert de capsule et de tête
const ball = []; { const rows = []; for (const h of [0, 1]) for (let i = 0; i <= 7; i++) rows.push([(i / 7 - 1 + h) * Math.PI / 2, h]); const at = ([a, h], j) => [Math.cos(a) * Math.cos(j / 24 * TAU), Math.sin(a), Math.cos(a) * Math.sin(j / 24 * TAU), h]; for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < 24; j++) ball.push(...at(rows[i], j), ...at(rows[i + 1], j), ...at(rows[i + 1], j + 1), ...at(rows[i], j), ...at(rows[i + 1], j + 1), ...at(rows[i], j + 1)); }
const NB = ball.length / 4, MAXC = 340, caps = new Float32Array(MAXC * 11); let nCaps = 0;
const bb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ball), gl.STATIC_DRAW);
const vaoBall = gl.createVertexArray(), vaoCap = gl.createVertexArray();
for (const v of [vaoBall, vaoCap]) { gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, bb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); }
// Mains sculptées : formes fondues entre elles puis transformées en une seule surface lisse
// Repère : x = côté du pouce, y = vers le bout des doigts, z = côté paume
const buildHand = (() => {
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
  const bone = (x, y, z, [a, b, ra, rb]) => { const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2], h = clamp((px * u + py * v + pz * w) / (u * u + v * v + w * w || 1)); return Math.hypot(px - u * h, py - v * h, pz - w * h) - mix(ra, rb, h); };
  const X = [.06, .02, -.02, -.058], Y = [.098, .106, .1, .084], LEN = [.128, .146, .134, .104];
  const chain = (pts, rad) => pts.slice(1).map((q, i) => [pts[i], q, rad[i], rad[i + 1]]);
  const straight = (k, a, z1, z2) => { const l = LEN[k], A = [X[k], Y[k] - .03, 0], B = [X[k] + Math.sin(a) * l * .5, Y[k] + Math.cos(a) * l * .5, z1], b = a * 1.1; return chain([A, B, [B[0] + Math.sin(b) * l * .5, B[1] + Math.cos(b) * l * .5, z2]], [.025, .0235, .02]); };
  const poses = {
    open: { f: [.2, .055, -.1, -.27].map((a, k) => straight(k, a, .004, .016)), t: chain([[.03, .015, .012], [.098, .062, .024], [.134, .112, .022]], [.034, .027, .022]) },
    rest: { f: [.05, .02, -.02, -.07].map((a, k) => straight(k, a, .022, .062)), t: chain([[.03, .015, .012], [.075, .065, .04], [.072, .118, .056]], [.034, .027, .022]) },
    fist: { f: X.map((x, k) => k === 1 ? chain([[x, .07, -.008], [x, .118, -.012], [x - .001, .196, -.006], [x - .004, .276, .002]], [.02, .0245, .0235, .0205]) : chain([[x, .05, -.006], [x, Y[k] + .012, -.01], [x, Y[k] + .012, .042], [x * .95, .035, .06]], [.018, .0215, .0225, .021])), t: chain([[.04, .012, .014], [.078, .052, .045], [.03, .068, .094]], [.034, .028, .024]) },
  };
  const make = ({ f, t }, fist, h) => {
    const sdf = (x, y, z) => {
      const qx = Math.abs(x) - .046, qy = Math.abs(y - (fist ? .046 : .052)) - (fist ? .028 : .036), qz = Math.abs(z - .004) - .006;
      let palm = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - .031;
      palm = smin(palm, bone(x, y, z, [[0, -.004, 0], [0, .03, 0], .0405, .044]), .04);
      let d = 9; for (const c of f) { let e = 9; for (const b of c) e = smin(e, bone(x, y, z, b), .008); d = smin(d, smin(palm, e, fist ? .016 : .022), fist ? .0015 : .004); }
      let e = 9; for (const b of t) e = smin(e, bone(x, y, z, b), .012);
      return smin(d, smin(palm, e, .035), .006);
    };
    // Surface lisse (« surface nets ») sur une grille de pas h
    const o = [-.125, -.1, -.065], n = [47, 69, 33].map((v) => Math.ceil(v * .0062 / h)), at = (i, j, k) => i + n[0] * (j + n[1] * k), g = new Float32Array(n[0] * n[1] * n[2]), id = new Int32Array(g.length).fill(-1), V = [], T = [];
    for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) g[at(i, j, k)] = sdf(o[0] + i * h, o[1] + j * h, o[2] + k * h);
    const grad = (p) => norm([0, 1, 2].map((a) => { const q = [...p], m = [...p]; q[a] += .0025; m[a] -= .0025; return sdf(...q) - sdf(...m); }));
    for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
      let c = 0, s = [0, 0, 0];
      for (let a = 0; a < 3; a++) for (let m = 0; m < 4; m++) { const q = [0, 0, 0]; q[(a + 1) % 3] = m & 1; q[(a + 2) % 3] = m >> 1; const A = g[at(i + q[0], j + q[1], k + q[2])], q2 = [...q]; q2[a] = 1; const B = g[at(i + q2[0], j + q2[1], k + q2[2])]; if (A < 0 !== B < 0) { q[a] = A / (A - B); s = s.map((v, e) => v + q[e]); c++; } }
      if (!c) continue;
      let p = [i, j, k].map((v, e) => o[e] + (v + s[e] / c) * h), N = grad(p); const d = sdf(...p); p = p.map((v, e) => v - N[e] * d); N = grad(p); id[at(i, j, k)] = V.length; V.push([...p, ...N]);
    }
    for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) for (let a = 0; a < 3; a++) {
      const e = [0, 0, 0]; e[a] = 1; if (g[at(i, j, k)] < 0 === g[at(i + e[0], j + e[1], k + e[2])] < 0) continue;
      const u = [0, 0, 0], v = [0, 0, 0]; u[(a + 1) % 3] = 1; v[(a + 2) % 3] = 1; const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => V[id[at(i - u[0] * x - v[0] * y, j - u[1] * x - v[1] * y, k - u[2] * x - v[2] * y)]]);
      if (q.every(Boolean)) T.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    }
    const vao = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(T), gl.STATIC_DRAW);
    for (const [l, o2] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o2); } return { vao, n: T.length / 6 };
  };
  return (k, h) => make(poses[k], k === 'fist', h);
})();
gl.bindVertexArray(vaoCap);
const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, caps.byteLength, gl.DYNAMIC_DRAW);
[[1, 4, 0], [2, 4, 16], [3, 3, 32]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 44, o); gl.vertexAttribDivisor(l, 1); });

// Les mains demandent un peu de calcul : on les prépare en arrière-plan, une par une (« fine » de près, « simple » de loin)
const hands3 = {};
[['rest', .0105, 'simple'], ['open', .0105, 'simple'], ['fist', .0105, 'simple'], ['fist', .0062, 'fine'], ['open', .0062, 'fine'], ['rest', .0062, 'fine']].reduce((wait, [k, h, q]) => { setTimeout(() => { if (!gl.isContextLost()) hands3[k + q] = buildHand(k, h); }, wait); return wait + 250; }, 600);

// ---------- Étiquettes du disque
function paint(draw, size, t) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'));
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); return t;
}
const texQ = gl.createTexture(), texA = gl.createTexture(), texRing = gl.createTexture(), DISPLAY = 'Unbounded,system-ui,sans-serif';
// Texte le plus grand possible dans le cercle, sur 3 lignes au plus
function fit(x, txt, top, bottom, max, font) {
  const words = txt.split(' ');
  for (let z = max; z >= 30; z -= 4) {
    x.font = font(z); const lh = z * 1.12, rows = Math.min(3, Math.floor((bottom - top) / lh));
    for (let n = 1; n <= rows; n++) {
      const y0 = (top + bottom) / 2 - (n - 1) * lh / 2, w = (i) => { const d = Math.abs(y0 + i * lh - 512) + z * .42; return d < 455 ? 2 * Math.sqrt(455 ** 2 - d * d) : 0; }, lines = []; let k = 0;
      for (let i = 0; i < n; i++) { let l = ''; while (k < words.length && x.measureText((l ? l + ' ' : '') + words[k]).width < w(i)) l += (l ? ' ' : '') + words[k++]; lines.push(l); }
      if (k === words.length && lines.every(Boolean)) { lines.forEach((l, i) => x.fillText(l, 512, y0 + i * lh)); return; }
    }
  }
}
function question() {
  paint((x) => { x.fillStyle = '#1a1130'; x.fillRect(0, 0, 1024, 1024); x.lineWidth = 8; for (let r = 60; r < 520; r += 52) { x.strokeStyle = `hsla(${265 + r / 8},80%,62%,.35)`; x.beginPath(); x.arc(512, 512, r, 0, TAU); x.stroke(); } x.fillStyle = '#f6f2ff'; x.font = `900 640px ${DISPLAY}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('?', 512, 550); }, 1024, texQ);
}
// Étiquette : la pochette assombrie, le titre, l'artiste et l'année
function label({ title, artist, meta }, cover) {
  paint((x) => {
    const g = x.createLinearGradient(0, 0, 0, 1024); g.addColorStop(0, '#3b1a78'); g.addColorStop(1, '#ff3d81'); x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
    if (cover) x.drawImage(cover, 0, 0, 1024, 1024);
    x.fillStyle = cover ? '#0d061eb4' : '#0d061e66'; x.fillRect(0, 0, 1024, 1024);
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.shadowColor = '#000b'; x.shadowBlur = 24;
    x.fillStyle = '#fff'; fit(x, title, 200, 600, 170, (z) => `900 ${z}px ${DISPLAY}`);
    x.fillStyle = '#ffd9e6'; fit(x, artist, 620, meta ? 800 : 860, 96, (z) => `800 ${z}px Manrope,system-ui,sans-serif`);
    if (meta) { x.fillStyle = '#fbbf24'; x.font = '800 52px Manrope,system-ui,sans-serif'; x.fillText(meta, 512, 862); }
    x.shadowBlur = 0; x.lineWidth = 14; x.strokeStyle = '#fff'; x.beginPath(); x.arc(512, 512, 503, 0, TAU); x.stroke();
  }, 1024, texA);
}
// Texte gravé autour du disque
function engrave(who) {
  paint((x) => {
    x.translate(512, 512); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `700 52px ${DISPLAY}`;
    const unit = `${who.toUpperCase()}  ★  `, n = Math.max(1, Math.floor(TAU * 435 / x.measureText(unit).width)), full = [...unit.repeat(n)], ws = full.map((c) => x.measureText(c).width), gap = (TAU * 435 - ws.reduce((a, b) => a + b, 0)) / full.length;
    let a = 0; full.forEach((c, i) => { const w = (ws[i] + gap) / 435; x.save(); x.rotate(a + w / 2); x.fillText(c, 0, -435); x.restore(); a += w; });
  }, 1024, texRing);
}
question(); Promise.all([document.fonts.load('900 60px Unbounded', 'é?'), document.fonts.load('700 60px Unbounded', 'é?'), document.fonts.load('800 60px Manrope', 'é')]).then(question).catch(() => {});

// ---------- Têtes : la photo rigolote du joueur, sinon son emoji
const css = (c, a = 1) => `rgba(${c.map((v) => Math.round(v * 255))},${a})`;
// Peau : pixels du visage qui ont une teinte de peau, sans les ombres, la barbe, les yeux ni les reflets
function skinOf(x) {
  const d = x.getImageData(0, 0, 512, 512).data, skin = [], any = [];
  for (let j = 130; j < 410; j += 2) for (let i = 140; i < 372; i += 2) {
    if (((i - 256) / 116) ** 2 + ((j - 270) / 140) ** 2 > 1) continue;
    const k = (j * 512 + i) * 4, [R, G, B] = [d[k], d[k + 1], d[k + 2]], px = [R, G, B, R * .3 + G * .59 + B * .11]; any.push(px);
    const cb = 128 - .169 * R - .331 * G + .5 * B, cr = 128 + .5 * R - .419 * G - .081 * B; if (cb > 77 && cb < 130 && cr > 131 && cr < 163) skin.push(px);
  }
  const l = (skin.length > any.length * .12 ? skin : any).sort((a, b) => a[3] - b[3]), m = l.slice(Math.floor(l.length * .45), Math.ceil(l.length * .8));
  return [0, 1, 2].map((c) => m.reduce((a, q) => a + q[c], 0) / m.length / 255);
}
const heads3 = new Map();
function person(p) {
  let h = heads3.get(p.id);
  if (!h) heads3.set(p.id, (h = { id: p.id, tex: gl.createTexture() }));
  h.name = p.name; h.rgb = hex(p.color);
  const key = p.photo ? p.photoUrl : p.avatar;
  if (h.key === key) return h;
  h.key = key; emojiHead(h, p.avatar);
  if (p.photo) photoHead(h, p.photoUrl).catch(() => {});
  return h;
}
function emojiHead(h, emoji) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d', { willReadFrequently: true });
  x.font = '390px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(emoji, 256, 280);
  // Peau du personnage : la couleur moyenne de l'emoji
  const d = x.getImageData(0, 0, 512, 512).data, s = [0, 0, 0]; let n = 0;
  for (let i = 0; i < d.length; i += 64) if (d[i + 3] > 200) { for (let j = 0; j < 3; j++) s[j] += d[i + j]; n++; }
  h.skin = h.hair = n ? s.map((v) => mix(v / n / 255, 1, .12)) : h.rgb;
  paint((y) => { y.fillStyle = css(h.skin); y.fillRect(0, 0, 512, 512); y.drawImage(c, 0, 0); }, 512, h.tex);
}
async function photoHead(h, url) {
  const im = await createImageBitmap(await (await fetch(url)).blob()), z = Math.min(im.width, im.height), c = document.createElement('canvas');
  if (h.key !== url || gl.isContextLost()) return;
  c.width = c.height = 512; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, (im.width - z) / 2, (im.height - z) / 2, z, z, 0, 0, 512, 512);
  const d = x.getImageData(196, 20, 120, 50).data, o = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) o[j] += d[i + j] / (d.length / 4) / 255;
  h.skin = skinOf(x); h.hair = o;
  paint((y) => { y.drawImage(c, -34, -44, 580, 580); y.setTransform(.88, 0, 0, 1, 31, 0); const g = y.createRadialGradient(256, 262, 178, 256, 262, 226); g.addColorStop(0, css(o, 0)); g.addColorStop(1, css(o)); y.fillStyle = g; y.fillRect(-100, -10, 712, 532); }, 512, h.tex);
}

// ---------- Étiquettes HTML accrochées à la 3D (200 px = 1 unité de la scène)
const tag = (cls) => { const d = document.createElement('div'); d.className = 'tag ' + cls; d.style.visibility = 'hidden'; box.append(d); return d; };
const tNum = tag('num'), tRank = Array.from({ length: MAX }, () => tag('rank')), tPts = Array.from({ length: MAX }, () => tag('pts'));

// ---------- État
let scene = -1, t = 0, T = 0, shake = 0, spin = 0, spinV = 3, boom = false, W = 1, H = 1, VP = null, last = 0;
let steps = [], gap = .6, rude = true, who = PAL[0], area = null, timer = null, freq = null, side = false, song = 0;
let accent = [...PAL[0]];
const bars = Array.from({ length: N }, () => ({ v: [0, 0, 0, .1, 0, .2, .26], d: [0, 0, 0, 0, 0, 0, 0], c: [0, 0, 0] }));
const conf = Array.from({ length: NC }, () => ({ p: [0, -9, 0], d: [0, 0, 0], r: [0, 0], w: [0, 0], s: 0, c: [1, 1, 1] }));
const cam = { e: [0, 9, 14], t: [0, 1, 0], v: [0, 0, .4] };
const disc = { p: [0, .35, 0], rx: -Math.PI / 2, s: 5.2, g: 0, ry: 0, a: 0, r: .36, j: 0 };
// Hauteur de la barre i : la vraie musique, avec une petite vague quand c'est silencieux
const spec = (i) => .13 + .05 * Math.sin(T * 2 + i * .5) + (freq ? 2.3 * (freq[2 + Math.floor((i < N / 2 ? i : N - i) * 2.1)] / 255) ** 1.7 : 0);
// Escalier : le gagnant (0) en haut à gauche, n marches
const stepW = () => (steps.length <= 5 ? 1.62 : steps.length <= 8 ? 1.45 : 1.3);
const stepX = (s) => (s - (steps.length - 1) / 2) * stepW();
const stepH = (s) => (steps.length - s) * Math.min(.8, steps.length > 1 ? .62 : 1, 3.4 / steps.length);
const stepAt = (s) => .7 + (steps.length - 1 - s) * gap;
const DIM = [.13, .11, .2], AMBER = [1, .75, .14];

function target(i) {
  const a = i / N * TAU + T * .16;
  if (scene === 1) { const R = 3.2 + 1.3 * out3((t - .1) * 2.5); return [[Math.cos(a) * R, 0, Math.sin(a) * R, .16 + 3 * Math.exp(-(((t - .4) * 4) ** 2)) + .28 * Math.abs(Math.sin(t * 5 + i / N * TAU * 3)), -a, .18, .3], who]; }
  if (scene === 2) { const b = (i / (N - 1) - .5) * (side ? .86 : 2.3); return [[Math.sin(b) * 8, 0, -Math.cos(b) * 5, .2 + spec(i) * (t > 2 ? 1.2 : .4), -b, side ? .08 : .22, .22], pal(i / N * .8 + T * .04)]; }
  if (scene === 3) {
    const n = steps.length, per = Math.floor(N / n) >= 12 ? 12 : Math.floor(N / n) >= 8 ? 8 : 6, s = Math.floor(i / per), j = i % per;
    if (s >= n) return [[0, 0, 0, 0, 0, 0, 0], DIM];
    const cols = per === 6 ? 3 : 4, rows = per / cols, w = (stepW() - .12) / cols, d = 1.125 / rows, up = t > stepAt(s) - .35 + j * .025;
    return [[stepX(s) + (j % cols - (cols - 1) / 2) * w, 0, (Math.floor(j / cols) - (rows - 1) / 2) * d, up ? stepH(s) : .07, 0, w - .015, d - .015], steps[s].who.rgb];
  }
  // Écoute : les barres s'éteignent une à une avec le temps qui passe ; la barre jaune marque l'indice
  const k = i / N, off = timer && k < timer.gone, mark = timer && timer.hint && !off && Math.abs(k - timer.hint) < .5 / N;
  return [[Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2, (spec(i) + (mark ? .5 : 0)) * out3(t * 1.2), -a, .18, .25], mark ? AMBER : off ? DIM : timer && timer.late ? PAL[0] : timer && timer.locked ? PAL[2] : pal(k + T * .05)];
}
function burst(n, p, pow) { for (const c of conf) { if (n-- <= 0) break; const a = Math.random() * TAU, e = Math.random(); c.p = [...p]; c.d = [Math.cos(a) * pow * e, pow * (.5 + Math.random() * .8), Math.sin(a) * pow * e * .7]; c.r = [a, e * 6]; c.w = [(Math.random() - .5) * 14, (Math.random() - .5) * 18]; c.s = .07 + Math.random() * .08; c.c = [...PAL, AMBER, [.64, .9, .2]][Math.floor(Math.random() * 6)]; } }
function go(n, at = 0) { scene = n; t = at; boom = at > 0; quiet = 1; if (n !== 1) return; spinV = calm ? 0 : -16; shake = calm ? 0 : 1; }

// Place la scène dans la page : dans la zone `area` (le disque à gauche), sinon au milieu de l'écran
function frameOf() {
  const full = Math.max(Math.tan(.36), Math.tan(.56) / (W / H));
  if (area && (scene === 0 || (scene === 2 && side))) { const r = area.getBoundingClientRect(); if (r.width) return [(r.left + r.width / 2) / W * 2 - 1, 1 - (r.top + r.height / 2) / H * 2, (scene ? 6 / 8.4 : 7.5 / 10) * H / 2 / Math.min(r.width * (scene ? 1.04 : 1), H * .86)]; }
  if (scene === 1) return [0, -.3, full * 1.1];
  if (scene === 3 && steps.final) return [0, -.08, full];
  return [0, 0, full];
}
function camera() {
  const a = calm ? 0 : T * .12;
  if (scene === 1) return t < .35 ? [[Math.sin(a) * 5, 1.2, Math.cos(a) * 5], [0, 1, 0]] : [[Math.sin(a) * 8.4, 2.6, Math.cos(a) * 8.4], [0, 1.2, 0]];
  if (scene === 2) { const z = out3((t - 1.3) / .8); return [[calm ? 0 : Math.sin(T * .4) * .9, 2.9, 9.4 - z], [0, 2.72, 0]]; }
  if (scene !== 3) return [[Math.sin(a) * 8.6, 5 + (calm ? 0 : Math.sin(T * .3) * .6), Math.cos(a) * 8.6], [0, .5, 0]];
  // La caméra monte l'escalier avec les joueurs, s'approche du gagnant, puis recule pour montrer tout le monde
  const n = steps.length - 1, A = stepAt(0), f = n ? clamp((t - .5) / A) : 1;
  if (t < A + .8) return [[mix(stepX(n) + 1.9, stepX(0) + 1.6, f), mix(stepH(n) + 1.6, stepH(0) + 1.7, f), 6.8], [mix(stepX(n) - .2, stepX(0) + .6, f), mix(stepH(n) + .7, stepH(0) + .7, f), 0]];
  if (t < A + 2.5) return [[stepX(0) + 1.1, stepH(0) + 1.15, 4.8], [stepX(0) + .1, stepH(0) + .85, 0]];
  const tall = stepH(0) + (steps.final ? 2.3 : 3), wide = (n + 1) * stepW() + 1.4, D = Math.max(tall / 2, wide / 2 / (W / H), 1.9) / cam.v[2] * (steps.final ? 1.45 : 1.06) + .6;
  return [[calm ? 0 : Math.sin((t - A) * .35) * 1.6, tall * .6 + 1, D], [0, tall * .47, 0]];
}
function update(dt) {
  T += dt; t += dt;
  const k = 1 - Math.exp(-dt * (scene === 1 && t < .35 ? 14 : 3.6)), ks = 1 - Math.exp(-dt * 5);
  const [e, g] = camera(), v = frameOf();
  for (let i = 0; i < 3; i++) { cam.e[i] += (e[i] - cam.e[i]) * k; cam.t[i] += (g[i] - cam.t[i]) * k; cam.v[i] += (v[i] - cam.v[i]) * k; }
  const want = scene === 1 || scene === 3 ? who : PAL[0];
  accent = accent.map((c, i) => mix(c, want[i], ks));
  shake *= Math.exp(-dt * 5);
  for (let i = 0; i < N; i++) {
    const [goal, col] = target(i), b = bars[i], stiff = scene === 0 ? 170 : 120, damp = scene === 3 ? 15 : 17;
    // Angle : toujours le chemin le plus court
    b.v[4] += Math.round((goal[4] - b.v[4]) / TAU) * TAU;
    for (let j = 0; j < 7; j++) { b.d[j] += ((goal[j] - b.v[j]) * stiff - b.d[j] * damp) * dt; b.v[j] += b.d[j] * dt; }
    for (let j = 0; j < 3; j++) b.c[j] += (col[j] - b.c[j]) * ks;
  }
  // Disque : il ne tourne pendant l'écoute que si la musique joue
  const sv = scene === 0 ? (timer && timer.playing ? 3 : .4) : scene === 1 ? 0 : 1.6; spinV += (sv - spinV) * (1 - Math.exp(-dt * (scene === 1 ? 11 : 2.5))); spin -= spinV * dt;
  const D = scene === 2 ? [0, 2.78 + Math.sin(T * 1.6) * .05, 0, 0, 5, .05] : scene === 3 ? [stepX(0), stepH(0) + 1.05, -1.7, 0, 3.9, t > stepAt(0) + .6 ? 1 : 0] : [0, .7 + (scene === 1 ? .12 * Math.exp(-t * 3) : 0), 0, -Math.PI / 2, 5.2, scene === 1 ? .8 : .1];
  const kd = 1 - Math.exp(-dt * 6); for (let i = 0; i < 3; i++) disc.p[i] += (D[i] - disc.p[i]) * kd; disc.rx += (D[3] - disc.rx) * kd; disc.s += (D[4] - disc.s) * kd; disc.g += (D[5] - disc.g) * kd;
  // Réponse : côté « ? », puis le disque se retourne et l'étiquette s'agrandit
  const open = scene === 2 && t > 1.75;
  if (scene === 2) disc.ry = t < 1.3 ? Math.PI * out3(t / .7) - .25 * out3((t - 1) / .3) : Math.PI - .25 + (3 * Math.PI + .25) * back((t - 1.3) / 1.05) + Math.sin(T * .9) * .13 * clamp(t - 2.4);
  else { disc.ry -= Math.round(disc.ry / TAU) * TAU; disc.ry -= disc.ry * kd; }
  disc.a += ((scene === 2 ? 1 : 0) - disc.a) * kd; disc.j += ((open ? 1 : 0) - disc.j) * (1 - Math.exp(-dt * 4));
  disc.r = scene === 2 ? (open ? .5 + .22 * back((t - 1.75) / .6) : mix(.36, .5, out3(t / .6))) : disc.r + (.36 - disc.r) * kd;
  if (open && !boom) { boom = true; if (song.party) { shake = calm ? 0 : .35; burst(NC, [0, 2.8, -.6], 10); } }
  if (scene === 3 && t > stepAt(0) + .75 && !boom) { boom = true; shake = calm ? 0 : .5; burst(NC, [stepX(0), stepH(0) + 1.4, -.5], 8); }
  for (const c of conf) if (c.s > .002) {
    c.d[1] -= 8 * dt; for (let i = 0; i < 3; i++) { c.d[i] *= 1 - 1.3 * dt; c.p[i] += c.d[i] * dt; } c.r[0] += c.w[0] * dt; c.r[1] += c.w[1] * dt;
    if (c.p[1] < .02) { c.p[1] = .02; c.d = [0, 0, 0]; c.w = [0, 0]; c.r[1] = 0; c.s *= 1 - 1.2 * dt; }
  } else c.s = 0;
}

// ---------- Personnages
const SHOE = [.1, .07, .16], PANTS = [.2, .18, .36], GOLD = [1, .76, .2], heads = [], hands = [];
function people() {
  nCaps = 0; hands.length = 0; heads.length = 0; if (scene !== 3) return;
  const lerp = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
  steps.forEach(({ who: p }, s) => {
    const u = t - stepAt(s); if (u < 0) return;
    const win = s === 0, live = clamp((u - .6) / .35), W2 = T * 8 + s * 1.3, fine = win && q3 > 0 ? 'fine' : q3 > 1 && steps.length <= 5 ? 'fine' : 'simple';
    const hop = win ? Math.abs(Math.sin(T * 5.2)) * .1 * live : Math.abs(Math.sin(T * 3 + s)) * .025 * live;
    const base = Math.max(stepH(s) * clamp((u + .35) / .5), .02) + 5 * (1 - bounce(u / .75)) + hop, sq = u > .27 ? 1 - .28 * Math.exp(-(u - .27) * 8) * Math.cos((u - .27) * 20) : 1.08;
    const yaw = Math.atan2(cam.e[0] - stepX(s), cam.e[2]) * .8 + (win ? 0 : Math.sin(T * 1.5 + s) * .08), cy = Math.cos(yaw), sy = Math.sin(yaw), fat = 1 / Math.sqrt(sq);
    const wd = ([x, y, z]) => [stepX(s) + (x * cy + z * sy) * fat, base + y * sq, (z * cy - x * sy) * fat];
    const cap = (a, ra, b, rb, c) => { if (nCaps < MAXC) caps.set([...wd(a), ra, ...wd(b), rb, ...c], nCaps++ * 11); };
    for (const d of [-1, 1]) { cap([d * .13, .09, 0], .085, [d * .11, .38, 0], .1, PANTS); cap([d * .14, .075, 0], .085, [d * .15, .07, .1], .08, SHOE); }
    cap([0, .43, 0], .21, [0, .74, 0], .15, p.rgb);
    const arm = (d, elbow, hand, dir, kind) => {
      const up = [d * .34, .98, .05], hi = [d * .42, 1.28, .05]; elbow = lerp(up, elbow, live); hand = lerp(hi, hand, live);
      cap([d * .17, .74, 0], .075, elbow, .065, p.rgb); cap(elbow, .058, hand, .052, p.skin);
      const mesh = hands3[kind + fine] || hands3[kind + 'simple']; if (!mesh) return;
      const th = kind === 'open' ? -d : d, z = kind === 'open' ? 1 : -1, O = wd(hand), S = 1.3;
      const col = (a) => wd(hand.map((v, i) => v + a[i])).map((v, i) => (v - O[i]) * S), X = col(norm([dir[1], -dir[0], 0]).map((v) => v * th * (kind === 'rest' ? -1 : 1))), Y = col(norm(dir)), Z = col([0, 0, z]);
      hands.push([mesh, new Float32Array([...X, 0, ...Y, 0, ...Z, 0, ...O, 1]), p.skin, kind === 'fist']);
    };
    const wave = (d) => { const a = .5 + .36 * Math.sin(W2), dir = [Math.sin(a) * d, Math.cos(a), 0], e = [d * .48, .8, .1]; arm(d, e, e.map((v, i) => v + dir[i] * .28), dir, 'open'); };
    if (win && rude) for (const d of [-1, 1]) { const y = .12 * Math.sin(T * 7 + (d > 0 ? Math.PI : 0)), dir = norm([d * (.14 + .08 * Math.sin(T * 7)), 1, 0]); arm(d, [d * .42, .62 + y * .4, .16], [d * .56, .9 + y, .3], dir, 'fist'); }
    else if (win) { wave(1); wave(-1); }
    else { wave(1); arm(-1, [-.31, .56, .02], [-.32, .36 + .02 * Math.sin(W2), .08], [0, -1, 0], 'rest'); }
    const hy = 1.17, tilt = win ? Math.sin(T * 5.2) * .09 : Math.sin(W2 * .5) * .07;
    heads.push([p, model(wd([0, hy, .02]), 0, yaw, -tilt, [.37 * fat, .39 * sq, .36 * fat])]);
    if (win) for (let k = 0; k < 9; k++) { const a = k / 9 * TAU, q = [Math.sin(a) * .2 + tilt * .4, hy + .36, Math.cos(a) * .2]; cap(q, .05, [q[0] * 1.25, q[1] + .17, q[2] * 1.25], .012, GOLD); }
  });
}

// ---------- Rendu
function place(el, p, s, o = 1) {
  const q = o > .01 && [0, 1, 3].map((r) => VP[r] * p[0] + VP[4 + r] * p[1] + VP[8 + r] * p[2] + VP[12 + r]);
  if (!q || q[2] < .1) { if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'; return; }
  el.style.visibility = 'visible'; el.style.opacity = o; el.style.zIndex = Math.round(1000 - q[2] * 10);
  el.style.transform = `translate(${(q[0] / q[2] * .5 + .5) * W}px,${(.5 - q[1] / q[2] * .5) * H}px) translate(-50%,-50%) scale(${s * H / 2 / cam.v[2] / q[2] / 200})`;
}
function tags() {
  if (timer && tNum.textContent !== timer.text) tNum.textContent = timer.text;
  place(tNum, [0, 1.75, 0], 1, scene === 0 && timer && timer.text ? clamp(t * 3) : 0);
  for (let s = 0; s < MAX; s++) {
    const on = scene === 3 && s < steps.length, u = on ? t - stepAt(s) : -1, h = on ? stepH(s) : 0;
    place(tRank[s], [on ? stepX(s) : 0, h + (s ? 1.83 : 2.02), 0], s ? 1 : 1.25, clamp((u - .6) * 4));
    place(tPts[s], [on ? stepX(s) : 0, Math.max(.22, h * .5), .62], back((u - .55) / .4), clamp((u - .55) * 5));
  }
}
// Finesse : 2 = complète, 1 = reflets simples, 0 = allégée. Elle baisse toute seule si l'écran peine, puis la 3D se coupe.
let q3 = level, quiet = 1, seen = 0, spent = 0;
const PIXELS = [8e5, 1.8e6, 3.6e6];
function watch(dt) {
  if (quiet > 0) { quiet -= dt; return; }
  if (dt > .25) return;
  spent += dt; if (++seen < 80) return;
  const avg = spent / seen; seen = spent = 0;
  if (q3 > 0 && avg > .025) { q3--; quiet = 1; } else if (!q3 && avg > .055) off('lent');
}
function off(why) { if (scene === -2) return; scene = -2; onOff(why); }
cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); off('perdu'); });

function render() {
  W = innerWidth; H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, Math.sqrt(PIXELS[q3] / (W * H))), w = Math.round(W * dpr), h = Math.round(H * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const asp = W / H;
  const q = shake * .16, e = [cam.e[0] + Math.sin(T * 71) * q, cam.e[1] + Math.sin(T * 83) * q, cam.e[2]];
  const view = look(e, cam.t), P = persp(2 * Math.atan(cam.v[2]), asp, .1, 80); P[8] = -cam.v[0]; P[9] = -cam.v[1]; VP = mul(P, view);
  let o = 0; const put = (p, s, r, c, g) => { inst.set([...p, ...s, ...r, ...c, g], o); o += 12; };
  for (const b of bars) { const y = Math.max(.02, b.v[3]); put([b.v[0], y / 2, b.v[2]], [Math.max(0, b.v[5]), y, Math.max(0, b.v[6])], [b.v[4], 0], b.c, scene === 3 ? .45 : .9); }
  for (const c of conf) put(c.p, [c.s, c.s * .12, c.s * .7], c.r, c.c, .7);
  gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst);
  people(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, caps.subarray(0, nCaps * 11));
  const wd = model(disc.p, disc.rx, disc.ry, spin, [disc.s, disc.s, .01]);
  gl.viewport(0, 0, w, h); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(vaoNone); gl.useProgram(pBg.p); gl.uniform1f(pBg.u.T, T); gl.uniform1f(pBg.u.A, asp); gl.uniform3fv(pBg.u.C, accent); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const solids = (M) => {
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
    gl.useProgram(pBox.p); gl.uniformMatrix4fv(pBox.u.VP, false, VP); gl.uniform1f(pBox.u.M, M); gl.uniform3fv(pBox.u.E, e); gl.bindVertexArray(vaoMany); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, N + NC);
    const u = pDisc.u; gl.useProgram(pDisc.p); gl.uniformMatrix4fv(u.VP, false, VP); gl.uniform1f(u.M, M); gl.uniform3fv(u.E, e); gl.uniform3fv(u.C, accent); gl.uniform1f(u.G, disc.g); gl.uniform1f(u.A, disc.a); gl.uniform1f(u.R, disc.r); gl.uniform1f(u.S, spin % TAU); gl.uniform1f(u.Z, T * .22 % TAU); gl.uniform1f(u.J, disc.j);
    [[texRing, u.K, 2], [texQ, u.B, 1], [texA, u.F, 0]].forEach(([x, l, i]) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x); gl.uniform1i(l, i); });
    gl.bindVertexArray(vaoOne); gl.uniformMatrix4fv(u.W, false, wd); gl.drawArrays(gl.TRIANGLES, 30, 6);
    if (!nCaps || (M < 0 && q3 < 2)) return;
    gl.useProgram(pCap.p); gl.uniformMatrix4fv(pCap.u.VP, false, VP); gl.uniform1f(pCap.u.M, M); gl.uniform3fv(pCap.u.E, e); gl.bindVertexArray(vaoCap); gl.drawArraysInstanced(gl.TRIANGLES, 0, NB, nCaps);
    const y = pHead.u; gl.useProgram(pHead.p); gl.uniformMatrix4fv(y.VP, false, VP); gl.uniform1f(y.M, M); gl.uniform3fv(y.E, e); gl.uniform1i(y.F, 0); gl.uniform1f(y.K, 0); gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(vaoBall);
    for (const [p, m] of heads) { gl.bindTexture(gl.TEXTURE_2D, p.tex); gl.uniform3fv(y.B, p.hair); gl.uniformMatrix4fv(y.W, false, m); gl.drawArrays(gl.TRIANGLES, 0, NB); }
    if (M < 0) return;
    const m = pHand.u; gl.useProgram(pHand.p); gl.uniformMatrix4fv(m.VP, false, VP); gl.uniform1f(m.M, M); gl.uniform3fv(m.E, e);
    for (const [g, X, skin, nail] of hands) { gl.bindVertexArray(g.vao); gl.uniformMatrix4fv(m.W, false, X); gl.uniform3fv(m.B, skin); gl.uniform4f(m.N, .0165, .273, nail ? .0125 : 0, .0165); gl.drawArrays(gl.TRIANGLES, 0, g.n); }
  };
  const flat = (p, s, x, y, K, A, R = 0) => { const u = pFlat.u; gl.useProgram(pFlat.p); gl.bindVertexArray(vaoNone); gl.uniformMatrix4fv(u.VP, false, VP); gl.uniform3fv(u.P, p); gl.uniform2fv(u.S, s); gl.uniform3fv(u.X, x); gl.uniform3fv(u.Y, y); gl.uniform1f(u.K, K); gl.uniform1f(u.A, A); gl.uniform1f(u.R, R); gl.uniform3fv(u.C, accent); gl.enable(gl.BLEND); gl.blendFunc(K ? gl.ONE : gl.SRC_ALPHA, K ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  // 1. reflet, 2. sol translucide avec l'onde de choc, 3. halo, 4. vraie scène
  if (q3) { solids(-1); gl.clear(gl.DEPTH_BUFFER_BIT); }
  const wave = scene === 1 ? t * 9 : 0; gl.disable(gl.DEPTH_TEST); flat([0, 0, 0], [16, 16], [1, 0, 0], [0, 0, -1], 0, scene === 1 ? 1.4 * Math.exp(-t * 1.7) : 0, wave);
  const X = [view[0], view[4], view[8]], Y = [view[1], view[5], view[9]];
  flat([disc.p[0], disc.p[1], disc.p[2] - .1], [disc.s * 1.1, disc.s * 1.1], X, Y, 1, .22 + disc.g * .4);
  solids(1); tags();
}

return {
  get level() { return q3; },
  get scene() { return scene; },
  // Prépare les têtes à l'avance ; les joueurs : { id, name, avatar, color, photo, photoUrl }
  players(list) { list.forEach(person); },
  listen(zone) { area = zone; go(0); },
  buzz(p) { who = person(p).rgb; go(1); },
  // Réponse sur le disque. party : quelqu'un a trouvé
  answer({ title, artist, meta, cover, text, party }) {
    const s = (song = { party }); side = false; label({ title, artist, meta }); engrave(text); go(2);
    if (!cover) return;
    const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { if (song === s && !gl.isContextLost()) label({ title, artist, meta }, im); }; im.src = cover;
  },
  // Le disque va se ranger à gauche, dans la zone, pour laisser la place aux détails
  aside(zone) { area = zone; side = true; if (scene !== 2) go(2, 3); },
  // Escalier : list = [{ player, points, sub }] du premier au dernier ; renvoie l'arrivée de chaque joueur et la durée conseillée, en secondes
  stairs(list, { seconds = 99, gesture = true, final = false } = {}) {
    steps = list.slice(0, MAX).map((x) => ({ who: person(x.player) })); steps.final = final; rude = gesture; who = steps[0].who.rgb;
    const n = steps.length; gap = n > 1 ? clamp((seconds - 4.6) / (n - 1), .16, final ? 1 : .75) : 0;
    list.slice(0, MAX).forEach((x, i) => { tRank[i].replaceChildren(Object.assign(document.createElement('b'), { textContent: x.player.name }), Object.assign(document.createElement('small'), { textContent: x.sub || '' })); const w = stepW() * (i ? 188 : 240); tRank[i].style.maxWidth = `${w}px`; tRank[i].firstChild.style.fontSize = `${clamp(w / x.player.name.length / .74, 27, 42)}px`; tPts[i].textContent = x.points; });
    go(3); return { lands: steps.map((_, i) => stepAt(i) + .27), end: stepAt(0) + 4.6 };
  },
  kick() { shake = calm ? 0 : .8; },
  // Une image. info : { text, gone, hint, late, locked, playing }, freq : le spectre du son
  tick(now, info, spectrum) {
    if (scene < 0) return; timer = info; freq = spectrum;
    const real = Math.min(1, (now - last) / 1000); last = now; watch(real);
    if (scene < 0) return;
    // Petits pas réguliers : les ressorts restent stables même si l'écran rame
    let left = Math.min(.1, real); while (left > 0) { update(Math.min(left, 1 / 50)); left -= 1 / 50; }
    render();
  },
  free() { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); },
  // Pour les vérifications : avance la scène de s secondes d'un coup
  skip(s) { for (let i = 0; i < s * 60; i++) update(1 / 60); render(); },
};
} };
