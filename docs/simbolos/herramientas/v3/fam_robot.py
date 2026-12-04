# Símbolo del robot KUKA KR 60-3 con su controlador KR C4 (alpha.20, 01/12/2026).
#   python3 docs/simbolos/herramientas/v3/fam_robot.py
# Arriba la bornera de entradas de Automático externo (con la fuente de 24 V
# interna), abajo las salidas (contactos con común DOC); al centro el
# gabinete, el puerto Ethernet (KUKAVARPROXY) y una pantalla con el estado.
# Sin logos de marca (lineamientos): solo el modelo en texto.
import os
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','..','app','renderer','assets','devices')+os.sep
INK='#1e2226'; OL='#1f2328'; ORANGE='#f26a1b'
def scr(x,y,r=11):
    return (f'<circle cx="{x}" cy="{y}" r="{r}" fill="#fbfbfc" stroke="{OL}" stroke-width="2.2"/>'
            f'<path d="M{x-6} {y}h12 M{x} {y-6}v12" fill="none" stroke="#2a2e33" stroke-width="3" stroke-linecap="round"/>')
def hit(t,x,y,side=None):
    s=f' data-side="{side}"' if side else ''
    return f'<circle class="jw-term" data-term="{t}" cx="{x}" cy="{y}" r="13"{s}/>'
def txt(x,y,s,size=12,fill=INK,anchor='middle',w=800,extra=''):
    return f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{fill}" text-anchor="{anchor}"{extra}>{s}</text>'
def vtxt(x,y,s,size=9,fill='#f1f3f5'):
    return f'<text x="{x}" y="{y}" font-size="{size}" font-weight="800" fill="{fill}" text-anchor="end" transform="rotate(-90 {x} {y})">{s}</text>'

W,H=520,400
s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Segoe UI,Noto Sans,Arial,sans-serif">'
# Borneras
s+=f'<rect x="20" y="4" width="440" height="92" rx="4" fill="#2a2e33" stroke="{OL}" stroke-width="2"/>'
s+=f'<rect x="20" y="304" width="400" height="92" rx="4" fill="#2a2e33" stroke="{OL}" stroke-width="2"/>'
ins=[('+24V','+24V','#ff8a80'),('0V','0V','#8ab4ff'),('MOVE_ENABLE','MOVE_EN',None),('DRIVES_OFF','DRV_OFF',None),('DRIVES_ON','DRV_ON',None),
     ('CONF_MESS','CONF_MESS',None),('EXT_START','EXT_START',None),('PGNO_VALID','PGNO_VAL',None),('PGNO1','PGNO 1',None),('PGNO2','PGNO 2',None),('PGNO3','PGNO 4',None)]
for i,(t,l,c) in enumerate(ins):
    x=40+i*40
    s+=scr(x,20)+hit(t,x,20)
    s+=vtxt(x+4,38,l,9,c or '#f1f3f5')
    if t not in('+24V','0V'):
        s+=f'<circle cx="{x}" cy="90" r="4" fill="#3a4048"/><circle cx="{x}" cy="90" r="4" fill="#37d67a" data-show="out.in_{t}"/>'
outs=[('DOC','DOC'),('Q_RC_RDY1','RC_RDY1'),('Q_ALARM_STOP','ALARM_ST'),('Q_PERI_RDY','PERI_RDY'),('Q_STOPMESS','STOPMESS'),('Q_PRO_ACT','PRO_ACT'),
      ('Q_IN_HOME','IN_HOME'),('Q_PGNO_REQ','PGNO_REQ'),('Q_APPL_RUN','APPL_RUN'),('Q_FIN','FIN')]
for i,(t,l) in enumerate(outs):
    x=40+i*40
    s+=scr(x,380)+hit(t,x,380,'b')
    s+=vtxt(x+4,362,l,9,'#ffd28a' if t=='DOC' else '#f1f3f5')
    if t!='DOC':
        k=t[2:]
        s+=f'<circle cx="{x}" cy="310" r="4" fill="#3a4048"/><circle cx="{x}" cy="310" r="4" fill="#37d67a" data-show="out.q_{k}"/>'
s+=txt(240,98+0,'',1)
# Gabinete KR C4 (puerta naranja con marco gris)
s+=f'<rect x="20" y="102" width="170" height="196" rx="5" fill="#3c4148" stroke="{OL}" stroke-width="2"/>'
s+=f'<rect x="32" y="112" width="146" height="176" rx="3" fill="{ORANGE}" stroke="#8a3a0c" stroke-width="1.5"/>'
s+=txt(105,140,'KR C4',20,'#2a1405',w=900)
s+=txt(105,160,'controlador',10,'#3a1a08',w=700)
s+=f'<rect x="56" y="170" width="98" height="24" rx="3" fill="#2a2e33"/>'
s+=f'<circle cx="70" cy="182" r="5" fill="#37d67a" data-show="out.accionamientos"/><circle cx="70" cy="182" r="5" fill="#3a4048" data-show="!out.accionamientos"/>'
s+=txt(108,186,'ACCION.',9,'#f1f3f5')
# Robot (silueta) sobre el gabinete
s+=(f'<g transform="translate(60 200)">'
    f'<rect x="10" y="68" width="60" height="12" rx="2" fill="#1d2024"/>'
    f'<rect x="22" y="52" width="36" height="18" rx="4" fill="{ORANGE}" stroke="#8a3a0c"/>'
    f'<path d="M40 56 L28 22" stroke="{ORANGE}" stroke-width="12" stroke-linecap="round"/>'
    f'<path d="M28 22 L66 14" stroke="{ORANGE}" stroke-width="9" stroke-linecap="round"/>'
    f'<circle cx="40" cy="56" r="7" fill="#1d2024"/><circle cx="28" cy="22" r="6" fill="#1d2024"/>'
    f'<path d="M66 14 V30 M62 30 H70" stroke="#5b6168" stroke-width="3"/>'
    f'<rect x="61" y="31" width="10" height="9" fill="#f08a24" data-show="out.conCaja"/>'
    f'</g>')
s+=txt(150,284,'KR 60-3',10,'#2a1405',w=900)
# Ethernet KLI
s+=f'<rect x="200" y="104" width="120" height="44" rx="4" fill="#e4e7eb" stroke="{OL}" stroke-width="1.5"/>'
s+=f'<rect x="210" y="112" width="28" height="22" rx="2" fill="#2a2e33"/><rect x="216" y="128" width="16" height="6" fill="#d6dade"/>'
s+=f'<circle cx="244" cy="116" r="3" fill="#37d67a" data-show="param.cable"/>'
s+=txt(282,121,'ETHERNET',9,INK)
s+=f'<text x="282" y="136" font-size="10" font-weight="800" fill="{INK}" text-anchor="middle" data-text="param.ip">192.168.250.30</text>'
s+=txt(260,144,'KUKAVARPROXY :7000',7.5,'#4a5058',w=700)
# Pantalla de estado
s+=f'<rect x="200" y="152" width="300" height="146" rx="5" fill="#101418" stroke="{OL}" stroke-width="2"/>'
rows=[('MODO','out.modo'),('PROG','out.programa'),('FALLA','out.fallaTxt'),('PALLET','out.enPallet'),('TCP X','out.x'),('TCP Y','out.y'),('TCP Z','out.z'),('OV %','out.ov')]
for i,(k,e) in enumerate(rows):
    col=i//4; r=i%4
    x=210+col*150; y=172+r*18
    s+=txt(x,y,k,10,'#8fa3b5',anchor='start',w=700)
    s+=f'<text x="{x+52}" y="{y}" font-size="11" font-weight="800" fill="#e9f7ee" text-anchor="start" data-text="{e}">—</text>'
s+=f'<g data-show="out.emergencia"><rect x="210" y="244" width="140" height="18" rx="3" fill="#ff2d20"/>{txt(280,257,"PARO DE EMERGENCIA",9.5,"#fff")}</g>'
s+=f'<g data-show="out.ocupado"><rect x="360" y="244" width="130" height="18" rx="3" fill="#f2a71d"/>{txt(425,257,"EN MOVIMIENTO",9.5,INK)}</g>'
# Botones (smartPAD): emergencia, acusar, marcha, pallet, caja
btn=[('acusar','ACUSAR','#e4e7eb','momentary',212),('marcha','MARCHA','#37d67a','momentary',266),('pallet','PALLET','#c9a46a','momentary',320),('pieza','+ CAJA','#f08a24','momentary',374)]
for a,l,c,k,x in btn:
    s+=(f'<g data-action="{a}" data-kind="{k}" style="cursor:pointer"><rect x="{x}" y="268" width="50" height="24" rx="4" fill="{c}" stroke="{OL}" stroke-width="1.5"/>'
        f'{txt(x+25,284,l,9,INK)}</g>')
s+=(f'<g data-action="emergencia" data-kind="toggle" style="cursor:pointer">'
    f'<circle cx="460" cy="280" r="16" fill="#f2cf1d" stroke="{OL}" stroke-width="1.5"/>'
    f'<circle cx="460" cy="280" r="11" fill="#d62828" stroke="#6a0f0f" stroke-width="1.5" data-show="!out.emergencia"/>'
    f'<circle cx="460" cy="282" r="9" fill="#a51d1d" stroke="#6a0f0f" stroke-width="1.5" data-show="out.emergencia"/></g>')
s+='</svg>'
open(OUT+'kuka-kr60.svg','w').write(s)
print('ok')
