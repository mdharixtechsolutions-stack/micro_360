// GPS geo-tagging utility with graceful branch-coordinate fallback (Plain JS)

const BRANCH_COORDS = {
  1: { lat: 13.0827, lng: 80.2707 }, // Chennai
  2: { lat: 9.9252, lng: 78.1198 },  // Madurai
  3: { lat: 11.0168, lng: 76.9558 }, // Coimbatore
  4: { lat: 10.7905, lng: 78.7047 }, // Trichy
};

export function captureGpsTag(branchId = 1) {
  return new Promise((resolve) => {
    const fallbackBase = BRANCH_COORDS[Number(branchId)] || BRANCH_COORDS[1];
    const fallback = () => {
      const jitterLat = (Math.random() - 0.5) * 0.004;
      const jitterLng = (Math.random() - 0.5) * 0.004;
      resolve({
        lat: Number((fallbackBase.lat + jitterLat).toFixed(6)),
        lng: Number((fallbackBase.lng + jitterLng).toFixed(6)),
        capturedAt: new Date().toISOString(),
        source: 'BRANCH_FALLBACK',
      });
    };

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      fallback();
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        fallback();
      }
    }, 3500);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            capturedAt: new Date().toISOString(),
            source: 'GPS',
          });
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fallback();
        },
        { enableHighAccuracy: true, timeout: 3000, maximumAge: 60000 }
      );
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        fallback();
      }
    }
  });
}

export function formatGpsLabel(lat, lng, capturedAt) {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') {
    return null;
  }
  const timePart = capturedAt
    ? new Date(capturedAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  return `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}${timePart ? ` • ${timePart}` : ''}`;
}
