function normalizeElements(input) {
  if (!input) return [];
  if (input instanceof Element) return [input];
  return Array.from(input).filter((item) => item instanceof Element);
}

export function printElements(input, { pageSize = 'A4 portrait', title = 'Micro360' } = {}) {
  const elements = normalizeElements(input);
  if (!elements.length) {
    window.alert('Nothing is available to print on this screen.');
    return;
  }

  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) {
    window.alert('Please allow pop-ups to print this document.');
    return;
  }

  const stylesheets = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .map((link) => `<link rel="stylesheet" href="${link.href}">`)
    .join('');
  const inlineStyles = Array.from(document.querySelectorAll('style'))
    .map((style) => style.outerHTML)
    .join('');
  const content = elements.map((element) => element.outerHTML).join('\n');

  printWindow.document.open();
  printWindow.document.write(`<!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${String(title).replace(/[<&>"']/g, '')}</title>${stylesheets}${inlineStyles}
    <style>
      @page { size: ${pageSize}; margin: 10mm; }
      html, body { width: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
      body { display: block !important; color: #0f172a !important; font-size: 11px !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      #root, .erp-app-shell, .erp-app-body, .erp-app-main { display: contents !important; }
      .no-print { display: none !important; }
      .print-only { display: block !important; }
      .a4-print-backdrop { position: static !important; display: block !important; inset: auto !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; background: #fff !important; }
      .a4-print-shell { width: 100% !important; max-width: 100% !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; overflow: visible !important; }
      .a4-print-sheet { box-sizing: border-box !important; max-width: 100% !important; margin-left: auto !important; margin-right: auto !important; box-shadow: none !important; }
      table { max-width: 100% !important; border-collapse: collapse !important; }
      tr, img { break-inside: avoid; page-break-inside: avoid; }
    </style></head><body>${content}</body></html>`);
  printWindow.document.close();

  let printed = false;
  const startPrint = () => {
    if (printed || printWindow.closed) return;
    printed = true;
    printWindow.focus();
    printWindow.print();
    printWindow.onafterprint = () => printWindow.close();
  };
  printWindow.addEventListener('load', () => {
    Promise.resolve(printWindow.document.fonts?.ready).finally(() => setTimeout(startPrint, 100));
  }, { once: true });
  setTimeout(startPrint, 1500);
}

export function printElement(selector, options) {
  printElements(document.querySelector(selector), options);
}
