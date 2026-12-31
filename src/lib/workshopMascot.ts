// Original transparent example, drawn once at export quality. Each expression uses
// identical anchors, just like a user's four aligned PNGs.
let cached: string[] | undefined;
export function workshopMascot() {
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.lineJoin = ctx.lineCap = 'round';
  const ink = '#102b4a';
  function paint(p: Path2D, fill: string | CanvasGradient, width: number) {
    if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
    if (width) { ctx.strokeStyle = ink; ctx.lineWidth = width; ctx.stroke(p); }
  }
  function path(d: string, fill: string | CanvasGradient = '', width = 6) { paint(new Path2D(d), fill, width); }
  function oval(x: number, y: number, w: number, h: number, fill: string, stroke = 0) {
    const p = new Path2D();
    p.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    paint(p, fill, stroke);
  }
  const skin = ctx.createLinearGradient(0, 120, 0, 293);
  skin.addColorStop(0, '#94eafd');
  skin.addColorStop(.64, '#d6f9ff');
  skin.addColorStop(1, '#73cbee');
  const body = ctx.createLinearGradient(0, 266, 0, 390);
  body.addColorStop(0, '#3899ff');
  body.addColorStop(1, '#2461db');
  cached = Array.from({ length: 4 }, (_, i) => {
    ctx.clearRect(0, 0, 400, 400);
    path('M82 389 Q84 339 117 319 C66 271 105 254 200 254 C295 254 334 271 283 319 Q316 339 318 389Z', body);
    path('M108 295 Q156 354 231 314 M292 295 Q263 338 180 351', '', 5);
    for (const x of [157,243]) {
      oval(x,343,7,7,ink);
      oval(x,360,3,18,'#fff');
    }
    path('M68 191 C53 -4 349 -4 332 191 L309 193 C321 26 79 26 91 193Z', '#244972');
    path('M81 181 C92 80 179 105 194 60 Q201 85 187 96 C266 86 314 127 319 181 C365 310 35 310 81 181Z',skin);
    oval(200,222,107,50,'#f0fdff');
    for (const side of [0,1]) {
      ctx.save();
      if (side) { ctx.translate(400,0); ctx.scale(-1,1); }
      path('M78 194 C33 187 9 146 38 139 Q56 139 73 168 C28 100 80 85 90 156', '#69c3ff');
      path('M90 163 C25 134 27 270 89 243 Q99 205 90 163Z','#244972');
      oval(69,204,17,30,'#438aff',4);
      oval(66,204,7,13,'#a2f5ff');
      oval(117,221,16,8,'#ff9f9d');
      if (i & 2) path('M126 202 Q143 213 160 202','',7);
      else {
        oval(144,196,15,21,ink);
        oval(140,187,5.5,6,'white');
        oval(148,207,5,3,'#4fafff');
      }
      ctx.restore();
    }
    if (i & 1) {
      path('M178 217 Q200 211 222 217 Q219 249 200 249 Q181 249 178 217Z','#622848',5);
      oval(200,238,11,6,'#ff8896');
    } else path('M182 219 Q191 233 200 220 Q209 233 218 219','',5);
    path('M339 229 Q342 270 264 262','',7);
    oval(260,261,17,11,'#345678',5);
    oval(256,259,6,3,'#87eaff');
    oval(154,132,10,5,'#fff');
    oval(136,141,4,4,'#fff');
    return canvas.toDataURL();
  });
  return cached;
}
