"""Reproducible original synthesized music/SFX. No samples or external recordings.
The generated audio files are dedicated to CC0-1.0 by this project.
Run with Python (numpy/scipy) and ffmpeg; all output belongs in public/audio.
"""
from pathlib import Path
import subprocess
import tempfile
import numpy as np
from scipy.io.wavfile import write
from scipy.signal import butter, sosfilt

ROOT = Path(__file__).resolve().parents[1] / "public/audio"
RATE = 44100
rng = np.random.default_rng(20261203)

def tone(freq, seconds, decay=3, metallic=False):
    t = np.arange(round(seconds * RATE)) / RATE
    x = np.sin(2*np.pi*freq*t) + .25*np.sin(2*np.pi*freq*2*t)
    if metallic:
        x += .16*np.sin(2*np.pi*freq*2.76*t)
    return x * np.minimum(t/.008, 1) * np.exp(-decay*t)

def noise(seconds, band=(700, 9000)):
    x = rng.normal(0, .3, round(seconds*RATE))
    return sosfilt(butter(2, band, btype="bandpass", fs=RATE, output="sos"), x)

def save(folder, name, x):
    target = ROOT/folder/f"{name}.mp3"
    target.parent.mkdir(parents=True, exist_ok=True)
    peak = np.max(np.abs(x))
    x = x / max(peak, .01) * .78
    fade = min(round(.008*RATE), len(x)//4)
    x[:fade] *= np.linspace(0,1,fade).reshape((-1,) + (1,)*(x.ndim-1))
    x[-fade:] *= np.linspace(1,0,fade).reshape((-1,) + (1,)*(x.ndim-1))
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp)/"source.wav"
        write(wav, RATE, (x*32767).astype(np.int16))
        subprocess.run(["ffmpeg","-v","error","-y","-i",str(wav),"-codec:a","libmp3lame","-b:a","160k",str(target)],check=True)
    print(target.relative_to(ROOT), f"{len(x)/RATE:.3f}s")

def music(name, bpm, root, mode, drums=True):
    beat = 60/bpm
    length = round(32*beat*RATE)
    x = np.zeros((length,2))
    def add(a, start, gain, pan=0):
        at = round(start*RATE) % length
        a = a*gain
        for channel, factor in enumerate((np.sqrt((1-pan)/2),np.sqrt((1+pan)/2))):
            ids=(at+np.arange(len(a)))%length
            np.add.at(x[:,channel],ids,a*factor)
    chord_roots=[0,5,3,7] if mode != "bright" else [0,7,9,5]
    third=4 if mode == "bright" else 3
    for bar in range(8):
        r=root+chord_roots[(bar//2)%4]
        for note in [r+12,r+12+third,r+19]:
            add(tone(440*2**((note-69)/12),beat*4, .7),bar*4*beat,.16, .25 if note%2 else -.25)
        for b in range(4):
            add(tone(440*2**((r-12-69)/12),beat*.85,5), (bar*4+b)*beat,.24)
            n=[r+24,r+24+third,r+31,r+36,r+31,r+24+third,r+29,r+31]
            for sub in range(2):
                idx=b*2+sub
                add(tone(440*2**((n[idx]-69)/12),beat*.8,7,mode=="plucked"),(bar*4+b+sub*.5)*beat,.12,(-1 if idx%2 else 1)*.5)
            if drums:
                if b in [0,2]:
                    t=np.arange(round(.28*RATE))/RATE
                    kick=np.sin(2*np.pi*(45*t+5*(1-np.exp(-30*t))))*np.exp(-14*t)
                    add(kick,(bar*4+b)*beat,.55)
                else:
                    t=np.arange(round(.15*RATE))/RATE
                    add(noise(.15,(1200,10000))*np.exp(-30*t),(bar*4+b)*beat,.5)
                for sub in range(2):
                    t=np.arange(round(.06*RATE))/RATE
                    add(noise(.06,(6000,15000))*np.exp(-65*t),(bar*4+b+sub*.5)*beat,.22)
    save("music",name,np.tanh(x))

for params in [
    ("midnight-lofi",80,57,"soft",True),
    ("neon-drive",128,57,"bright",True),
    ("warm-piano",72,60,"soft",False),
    ("desert-pulse",100,57,"plucked",True),
    ("documentary-bed",90,50,"soft",False),
    ("bright-vlog",120,60,"bright",True),
    ("cinematic",110,50,"soft",True),
    ("chill",85,57,"soft",False),
    ("upbeat",124,60,"bright",True),
]: music(*params)

for name, seconds in [("whoosh",.8),("riser",2.4),("reverse-sweep",1.2),("glitch",.65),("impact",1.8),("bass-drop",1.5),("shutter",.3),("sparkle",1.5),("heartbeat",1.4),("notification",.8),("typing",1.5),("countdown",3.0),("transition-hit",.9),("sci-fi",1.8),("click",.12),("pop",.25),("swipe",.5),("success",.9),("error",.6),("applause",2.2)]:
    t=np.arange(round(seconds*RATE))/RATE
    if name in ["whoosh","riser","reverse-sweep","swipe"]:
        env=np.sin(np.pi*t/seconds)**2 if name in ["whoosh","swipe"] else (t/seconds)**2
        x=noise(seconds,(400,11000))*env
        if name=="riser": x+=.1*np.sin(2*np.pi*(200*t+700*t*t))*env
    elif name in ["impact","bass-drop","transition-hit"]:
        x=np.sin(2*np.pi*(38*t+8*(1-np.exp(-8*t))))*np.exp(-4*t)
        x+=noise(seconds,(100,8000))*np.exp(-12*t)
    elif name=="glitch":
        x=(np.sin(2*np.pi*730*t)+noise(seconds))*((t*24%1)<.3)*np.exp(-3*t)
    elif name in ["shutter","typing"]:
        x=noise(seconds,(1500,12000))*np.exp(-((t%(seconds/7 if name=="typing" else .09)))*110)
    elif name=="heartbeat":
        x=np.zeros(len(t))
        for start in [.05,.25,.85,1.05]:
            at=round(start*RATE); pulse=tone(55,.22,20); x[at:at+len(pulse)]+=pulse[:len(x)-at]
    elif name=="countdown":
        x=np.zeros(len(t))
        for i in range(3):
            at=i*RATE; pulse=tone(880 if i<2 else 1320,.4,10); x[at:at+len(pulse)]+=pulse
    elif name=="sci-fi":
        x=np.sin(2*np.pi*(160*t+350*t*t))*np.sin(2*np.pi*7*t)*np.exp(-2*t)
    elif name=="click":
        x=noise(seconds)*np.exp(-90*t)
    elif name=="pop":
        x=np.sin(2*np.pi*(800*t-1000*t*t))*np.exp(-22*t)
    elif name=="error":
        x=np.sin(2*np.pi*220*t)*np.exp(-6*t)
    elif name=="applause":
        x=noise(seconds,(1000,9000))*(.4+.6*np.sin(2*np.pi*18*t)**2)*np.sin(np.pi*t/seconds)**.5
    else:
        x=np.zeros(len(t))
        for i,freq in enumerate([880,1108.73,1318.51]):
            at=round(i*.12*RATE); pulse=tone(freq,seconds-i*.12,5,True); x[at:at+len(pulse)]+=pulse[:len(x)-at]
    save("sfx",name,x)