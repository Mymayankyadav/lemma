import sys, math
def hx(h):
    h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in (0,2,4))
def lin(c):
    c/=255; return c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4
def L(h):
    r,g,b=hx(h); return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b)
def cr(a,b):
    la,lb=L(a),L(b); return (max(la,lb)+0.05)/(min(la,lb)+0.05)
def blend(fg,a,bg):
    f,b=hx(fg),hx(bg); return '#'+''.join('%02X'%round(f[i]*a+b[i]*(1-a)) for i in range(3))
# APCA (0.0.98G-4g) simplified
def apca(txt,bg):
    def y(h):
        r,g,b=[(c/255)**2.4 for c in hx(h)]; v=0.2126729*r+0.7151522*g+0.0721750*b
        return v if v>0.022 else v+(0.022-v)**1.414
    yt,yb=y(txt),y(bg)
    if yb>yt: s=(yb**0.56-yt**0.57)*1.14; return 0 if s<0.1 else (s-0.027)*100
    s=(yb**0.65-yt**0.62)*1.14; return 0 if s>-0.1 else (s+0.027)*100
if __name__=='__main__':
    for pair in sys.argv[1:]:
        a,b=pair.split('/'); print(f'{a} on {b}: {cr(a,b):.2f}:1  APCA Lc {apca(a,b):.0f}')
