'use client';

import { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type { ListedCourierBill } from '@/lib/courier-bills';
import { makeCourierPrintPdf, type PrintSource } from '@/lib/courier-print-pdf';
import styles from './reconciliation.module.css';

const secondary = 'msp-action-button msp-action-button--secondary';

export function CourierBillPrint({ bill, onClose }: { bill: ListedCourierBill; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [prepared, setPrepared] = useState(true);
  const [copies, setCopies] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(bill.status === 'paid');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pdfUrl, setPdfUrl] = useState('');
  const base = `/api/courier/bills/${bill.id}`;
  const reference = bill.invoice.invoiceNumber || 'Draft';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (bill.status !== 'paid') return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${base}/paid-copies`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Paid copies could not be loaded. Close Print and try again.');
        const { files }: { files: string[] } = await response.json();
        setCopies(files);
      } catch {
        if (!controller.signal.aborted) setNotice('Paid copies could not be loaded. Close Print and try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [base, bill.status]);

  async function printSelection() {
    const sources: PrintSource[] = prepared ? [{ label: 'Prepared bill', url: `${base}/prepared` }] : [];
    copies.forEach((name, index) => {
      if (selected.includes(name)) sources.push({
        label: `Paid copy ${index + 1}`,
        url: `${base}/paid-copies?file=${encodeURIComponent(name)}`,
      });
    });
    if (!sources.length) return;
    const preview = window.open('', '_blank');
    if (preview) {
      preview.opener = null;
      preview.document.title = 'Preparing invoice PDF';
      preview.document.body.textContent = 'Preparing invoice PDF…';
    }
    setWorking(true);
    setError('');
    setPdfUrl('');
    try {
      const pdf = await makeCourierPrintPdf(sources, `Courier bill ${reference}`);
      const url = URL.createObjectURL(pdf);
      setPdfUrl(url);
      // Give the PDF viewer time to open the file, including when a popup is blocked.
      window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      if (preview && !preview.closed) preview.location.replace(url);
    } catch (failure) {
      preview?.close();
      setError(failure instanceof Error ? failure.message : 'Could not prepare the print PDF. Please retry.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <dialog ref={dialog} className={styles.printDialog} aria-labelledby="courier-print-title"
      onClose={onClose} onCancel={event => { if (working) event.preventDefault(); }}>
      <h2 id="courier-print-title">Print {reference}</h2>
      <fieldset className={styles.printChoices} disabled={working}>
        <legend>Choose pages to print</legend>
        <label><input type="checkbox" checked={prepared} onChange={event => setPrepared(event.target.checked)} /> Prepared bill</label>
        {copies.map((name, index) => (
          <label key={name}>
            <input type="checkbox" checked={selected.includes(name)}
              onChange={event => setSelected(current => event.target.checked ? [...current, name] : current.filter(item => item !== name))} />
            Paid copy {index + 1} ({name.split('.').pop()})
          </label>
        ))}
      </fieldset>
      {bill.status !== 'paid' && <p>Paid copies are available after payment is recorded.</p>}
      {loading && <p role="status">Loading paid copies…</p>}
      {notice && <p role="status">{notice}</p>}
      {bill.status === 'paid' && !loading && !notice && !copies.length && <p>No paid copies attached.</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {pdfUrl && <p role="status">Use your PDF viewer’s Print command. <a href={pdfUrl} target="_blank" rel="noreferrer">Open the printable PDF</a></p>}
      <div className={styles.printActions}>
        <button type="button" className={secondary} disabled={working} onClick={() => dialog.current?.close()}>Close</button>
        <button type="button" className="msp-action-button" disabled={working || (!prepared && !selected.length)}
          onClick={() => void printSelection()}>
          <Printer size={18} aria-hidden="true" /> {working ? 'Preparing PDF…' : 'Open print preview'}
        </button>
      </div>
    </dialog>
  );
}
