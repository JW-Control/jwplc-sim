# Símbolos del transformador de mando y el chispero (alpha.20, 30/11/2026).
#   python3 docs/simbolos/herramientas/v3/fam_quemador.py
import os
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','..','app','renderer','assets','devices')+os.sep
INK='#1e2226'; OL='#1f2328'
def scr(x,y,r=13):
    return (f'<circle cx="{x}" cy="{y}" r="{r}" fill="#fbfbfc" stroke="{OL}" stroke-width="2.4"/>'
            f'<circle cx="{x}" cy="{y}" r="{r*0.754:.1f}" fill="none" stroke="#a3aab2" stroke-width="1.2"/>'
            f'<path d="M{x-7.1:.1f} {y}h14.3 M{x} {y-7.1:.1f}v14.3" fill="none" stroke="#2a2e33" stroke-width="3.4" stroke-linecap="round"/>')
def hit(t,x,y,side=None):
    s=f' data-side="{side}"' if side else ''
    return f'<circle class="jw-term" data-term="{t}" cx="{x}" cy="{y}" r="14"{s}/>'
def lab(x,y,s,size=16,fill=INK,anchor='middle',w=800,extra=''):
    return f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{fill}" text-anchor="{anchor}" stroke="#ffffff" stroke-width="3" paint-order="stroke" stroke-linejoin="round"{extra}>{s}</text>'
def txt(x,y,s,size=14,fill=INK,anchor='middle',w=800,extra=''):
    return f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{fill}" text-anchor="{anchor}"{extra}>{s}</text>'
def brand(x,y,w,datum=''):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="22" fill="#15181c" stroke="{OL}" stroke-width="1.5"/>'
            f'<text x="{x+7}" y="{y+16}" font-size="14" font-weight="900" fill="#fff">JW</text>'
            f'<text x="{x+31}" y="{y+15}" font-size="6.5" font-weight="800" fill="#c9ced4" letter-spacing=".6">CONTROL</text>'
            + (f'<text x="{x+w-7}" y="{y+16}" font-size="12" font-weight="800" fill="#fff" text-anchor="end">{datum}</text>' if datum else ''))
def head(w,h):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" font-family="Segoe UI,Noto Sans,Arial,sans-serif">'
def damaged(cx,cy):
    return (f'<g data-show="damaged"><rect x="{cx-44}" y="{cy-10}" width="88" height="20" rx="3" fill="#d64541" stroke="#7a1f1c" stroke-width="1"/>'
            f'<text x="{cx}" y="{cy+4.5}" font-size="11" font-weight="800" fill="#fff" text-anchor="middle">QUEMADO</text></g>')

# ---------------------------------------------------------------- transformador 200x260
W,H=200,260
s=head(W,H)
# Placa de montaje (base) con 4 agujeros
s+=f'<rect x="6" y="54" width="188" height="150" rx="3" fill="#c4c9cf" stroke="{OL}" stroke-width="2"/>'
for x,y in [(16,64),(184,64),(16,194),(184,194)]:
    s+=f'<circle cx="{x}" cy="{y}" r="4" fill="#5b6168"/>'
# Núcleo laminado (E-I) en vista frontal
s+=f'<rect x="30" y="64" width="140" height="120" rx="2" fill="#4a5058" stroke="{OL}" stroke-width="2"/>'
for i in range(1,12):
    y=64+i*10
    s+=f'<path d="M30 {y}H170" stroke="#3a4048" stroke-width="1.2"/>'
# Bobinas: primario (izquierda) y secundario (derecha), cobre plano
s+=f'<rect x="44" y="76" width="52" height="96" rx="8" fill="#c77a3a" stroke="#6e3c14" stroke-width="2"/>'
s+=f'<rect x="104" y="76" width="52" height="96" rx="8" fill="#d99a4e" stroke="#6e3c14" stroke-width="2"/>'
for i in range(1,8):
    y=76+i*12
    s+=f'<path d="M46 {y}H94 M106 {y}H154" stroke="#8a4b1c" stroke-width="1"/>'
# Rótulos sobre las bobinas
s+=f'<rect x="48" y="112" width="44" height="24" rx="3" fill="#ffffff" stroke="{OL}" stroke-width="1.2"/>'
s+=txt(70,123,'PRI',9,'#4a5058')+txt(70,133,'220 V',10)
s+=f'<rect x="108" y="112" width="44" height="24" rx="3" fill="#ffffff" stroke="{OL}" stroke-width="1.2"/>'
s+=txt(130,123,'SEC',9,'#4a5058')+f'<text x="130" y="133" font-size="10" font-weight="800" fill="{INK}" text-anchor="middle" data-text="param.secondary">24VAC</text>'
# Franja JW con la potencia
s+=brand(6,182,188)
s+=f'<text x="166" y="198" font-size="12" font-weight="800" fill="#fff" text-anchor="end" data-text="param.va">100</text>'
s+=f'<text x="187" y="198" font-size="9" font-weight="800" fill="#c9ced4" text-anchor="end">VA</text>'
# Borneras: arriba H1 H2 PE, abajo X1 X2
s+=f'<rect x="10" y="4" width="180" height="46" rx="3" fill="#2a2e33" stroke="{OL}" stroke-width="2"/>'
s+=f'<rect x="30" y="208" width="140" height="48" rx="3" fill="#2a2e33" stroke="{OL}" stroke-width="2"/>'
for t,x in [('H1',40),('H2',100),('PE',160)]:
    s+=scr(x,22)+hit(t,x,22)
    s+=txt(x,45,t,11,'#f1f3f5' if t!='PE' else '#7fd67f')
for t,x in [('X1',60),('X2',140)]:
    s+=scr(x,238)+hit(t,x,238,'b')
    s+=txt(x,222,t,11,'#f1f3f5')
# Símbolo de tierra junto a PE
# Indicadores: secundario con tensión (verde) / protección disparada
s+=f'<g data-show="out.on"><rect x="76" y="212" width="48" height="14" rx="3" fill="#12c41a" stroke="{OL}" stroke-width="1"/><text x="100" y="223" font-size="9" font-weight="900" fill="#0b2a0c" text-anchor="middle" data-text="out.secTxt">24 VAC</text></g>'
s+=f'<g data-show="out.tripped"><rect x="56" y="140" width="88" height="18" rx="3" fill="#ff2d20"/><text x="100" y="153" font-size="10" font-weight="800" fill="#fff" text-anchor="middle">CORTO SEC.</text></g>'
s+=f'<g data-show="out.carga>100"><rect x="56" y="88" width="88" height="18" rx="3" fill="#f2a71d"/><text x="100" y="101" font-size="10" font-weight="800" fill="#1e2226" text-anchor="middle">SOBRECARGA</text></g>'
s+=damaged(100,150)
s+='</svg>'
open(OUT+'transformer.svg','w').write(s)

# ---------------------------------------------------------------- chispero 220x300
W,H=220,300
s=head(W,H)
# Caja metálica negra con aletas
s+=f'<rect x="14" y="40" width="168" height="140" rx="6" fill="#23272c" stroke="{OL}" stroke-width="2.5"/>'
s+=f'<rect x="20" y="46" width="156" height="128" rx="4" fill="none" stroke="#3d434b" stroke-width="1.5"/>'
# Bornera de entrada arriba
s+=f'<rect x="14" y="4" width="168" height="40" rx="3" fill="#d5d9de" stroke="{OL}" stroke-width="2"/>'
for t,x,c in [('L',40,INK),('N',100,INK),('PE',160,'#2e7d32')]:
    s+=scr(x,20)+hit(t,x,20)
s+=txt(40,58,'L',12,'#f1f3f5')+txt(100,58,'N',12,'#f1f3f5')+txt(160,58,'PE',12,'#7fd67f')
# Placa de datos
s+=f'<rect x="38" y="70" width="120" height="58" rx="3" fill="#f1f3f5" stroke="{OL}" stroke-width="1.5"/>'
s+=txt(98,88,'CHISPERO',14,INK,w=900)
s+=f'<text x="98" y="106" font-size="13" font-weight="800" fill="{INK}" text-anchor="middle"><tspan>IN </tspan><tspan data-text="param.rating">24VAC</tspan></text>'
s+=f'<text x="98" y="122" font-size="12" font-weight="800" fill="#b3261e" text-anchor="middle"><tspan>OUT </tspan><tspan data-text="param.kv">15</tspan><tspan> kV</tspan></text>'
# Rayo de alta tensión (advertencia)
s+=f'<path d="M46 138 l14 0 l-8 12 l10 0 l-18 22 l5 -15 l-9 0 z" fill="#f2cf1d" stroke="{OL}" stroke-width="1.2"/>'
# LED energizado
s+=f'<circle cx="152" cy="150" r="7" fill="#3a2a10" stroke="{OL}" stroke-width="1.5"/>'
s+=f'<circle cx="152" cy="150" r="5" fill="#ffb020" data-show="out.energized"/>'
s+=txt(128,154,'ON',10,'#c9ced4')
# Salida AT: aislador cerámico abajo a la derecha
s+=f'<rect x="132" y="180" width="24" height="18" rx="3" fill="#efe9dc" stroke="{OL}" stroke-width="1.5"/>'
s+=f'<path d="M132 186 H156 M132 192 H156" stroke="#b9b09a" stroke-width="1"/>'
s+=txt(186,194,'AT',11,'#b3261e',anchor='middle',w=900)
# Cable de alta tensión rojo grueso hasta el electrodo
s+=f'<path d="M144 198 C144 230 110 226 104 244" fill="none" stroke="#b3261e" stroke-width="7" stroke-linecap="round"/>'
# Quemador (tubo) y electrodo
s+=f'<rect x="10" y="262" width="150" height="26" rx="12" fill="#8f969e" stroke="{OL}" stroke-width="2"/>'
for x in range(30,150,18):
    s+=f'<circle cx="{x}" cy="268" r="2.5" fill="#3a4048"/>'
s+=txt(60,284,'quemador',9,'#1e2226',w=700)
s+=f'<rect x="96" y="242" width="14" height="10" rx="2" fill="#efe9dc" stroke="{OL}" stroke-width="1.2"/>'
s+=f'<path d="M103 252 V258" stroke="#5b6168" stroke-width="3" stroke-linecap="round"/>'
# Llama/chispa: arco entre la punta del electrodo (103,258) y el quemador (103,262)
s+=('<g data-show="out.spark">'
    '<ellipse cx="103" cy="258" rx="22" ry="12" fill="#7fc8ff" opacity=".35">'
    '<animate attributeName="opacity" values=".15;.55;.2;.45;.15" dur="0.4s" repeatCount="indefinite"/></ellipse>'
    '<path d="M103 254 l-6 4 l7 2 l-5 5 l10 -6 l-7 -1 l5 -4 z" fill="#fffbe0" stroke="#3ab0ff" stroke-width="1.2">'
    '<animate attributeName="opacity" values="1;0.2;1;0.6;1" dur="0.25s" repeatCount="indefinite"/></path>'
    '<path d="M88 250 l-6 -6 M118 250 l6 -6 M90 262 l-8 2 M116 262 l8 2" stroke="#ffe066" stroke-width="2" stroke-linecap="round">'
    '<animate attributeName="opacity" values="0;1;0;1;0" dur="0.3s" repeatCount="indefinite"/></path>'
    f'<rect x="150" y="226" width="64" height="18" rx="3" fill="#ffe066" stroke="{OL}" stroke-width="1"/>'
    f'<text x="182" y="239" font-size="10" font-weight="900" fill="{INK}" text-anchor="middle">CHISPA</text>'
    '</g>')
s+=(f'<g data-show="out.sinTierra"><rect x="20" y="196" width="104" height="18" rx="3" fill="#ff2d20"/>'
    f'<text x="72" y="209" font-size="10" font-weight="800" fill="#fff" text-anchor="middle">SIN PE: SIN CHISPA</text></g>')
s+=damaged(98,100)
s+='</svg>'
open(OUT+'igniter.svg','w').write(s)
print('ok')
