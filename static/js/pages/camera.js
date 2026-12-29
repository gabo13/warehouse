// Lekéri és visszaadja a kameraoldal HTML-tartalmát.
export default async function camera() {
    console.log('Rendering camera page');
    try {
        const response = await fetch('/pages/camera');
        const html = await response.text();
        return html;
    } catch (error) {
        console.error('Error fetching camera page:', error);
        return '<h1>Error</h1><p>Failed to load camera page.</p>';
    }
}

let stream = null;

// Engedélyt kér a hátsó kamerához, megjeleníti az élőképet és kattintásra fotóz.
export async function startCamera() {
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: "environment"
            },
            audio: false
        });

        const video = document.getElementById('camera-stream');
        video.srcObject = stream;

    } catch (error) {
        alert("Kamera indítása sikertelen:", error);
    }
    document.getElementById('camera-stream').addEventListener('click', () => {
        // Handle camera stream click event
        console.info("Kamera streamre kattintva.");
        captureImage();
    });
}

// Leállítja a kamera adatfolyamának összes sávját.
export async function stopCamera() {
    if (stream) {
        const tracks = stream.getTracks();
        tracks.forEach(track => track.stop());
        stream = null;
        //alert("Kamera leállítva.");
    }
}

// Fényképet készít az aktív kamerával, majd feltölti a szerverre.
async function captureImage() {
    if (!stream) {
        console.info("Nincs aktív kamera stream.");
        return;
    }

    const video = document.getElementById('camera-stream');
    const canvas = document.createElement('canvas');
    const track = stream.getVideoTracks()[0];
    const imageCapture = new ImageCapture(track);

    const caps = await imageCapture.getPhotoCapabilities();
    const blob = await imageCapture.takePhoto({
        imageWidth: caps.imageWidth.max,
        imageHeight: caps.imageHeight.max
        }); 
    const fd = new FormData();
    fd.append('kep', blob, generateFilename('jpg'))
    for (const [key, value] of fd.entries()) {
        console.log(`${key}:`, value);
    }

    await fetch('/image-upload', {method: 'POST', body: fd});
    //canvas.width = track.getSettings().width;
    //canvas.height = track..getSettings().height;
    //console.info(`${canvas.width} ${canvas.height}`);

    //const context = canvas.getContext('2d');
    //context.drawImage(video, 0, 0, canvas.width, canvas.height);

    //const imageDataUrl = canvas.toDataURL('image/png');
    console.log(`Kép rögzítve (x${canvas.width},y${canvas.height})`);
    //alert("Kép rögzítve. Ellenőrizze a konzolt a részletekért.");
}
// Dátum- és időbélyegből képfájlnevet állít elő a megadott kiterjesztéssel.
function generateFilename(kiterjesztes = 'jpg') {
    const most = new Date();

    const ev = most.getFullYear();
    const honap = String(most.getMonth() + 1).padStart(2, '0'); // A hónapok 0-tól indulnak!
    const nap = String(most.getDate()).padStart(2, '0');
    const ora = String(most.getHours()).padStart(2, '0');
    const perc = String(most.getMinutes()).padStart(2, '0');
    const masodperc = String(most.getSeconds()).padStart(2, '0');

    return `${ev}${honap}${nap}${ora}${perc}${masodperc}.${kiterjesztes}`;
}
