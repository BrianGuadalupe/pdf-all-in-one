// Everything that changes or creates PDFs (pdf-lib).
import {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFRawStream, PDFNumber, PDFObjectCopier,
  decodePDFRawStream, degrees,
} from '@cantoo/pdf-lib';

const N = name => PDFName.of(name);
const INHERITABLE = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

/** An empty password also opens files that are encrypted but need no password to be read. */
export const loadDoc = (bytes, password = '') => PDFDocument.load(bytes, { password });

const dictOf = (doc, obj) => {
  const value = doc.context.lookup(obj);
  return value instanceof PDFDict ? value : value instanceof PDFStream ? value.dict : undefined;
};

// ── Page tree ──

/**
 * Gives every page its own attributes and resource dictionaries instead of ones inherited from
 * or shared with other pages, so a page can be moved, emptied or removed without side effects.
 */
function isolatePages(doc) {
  const pages = doc.getPages();
  for (const { node } of pages) {
    for (const key of INHERITABLE) {
      const value = node.getInheritableAttribute(N(key));
      if (value) node.set(N(key), value);
    }
    const resources = (dictOf(doc, node.get(N('Resources'))) ?? doc.context.obj({})).clone();
    for (const key of ['Font', 'XObject', 'ExtGState']) {
      resources.set(N(key), (dictOf(doc, resources.get(N(key))) ?? doc.context.obj({})).clone());
    }
    node.set(N('Resources'), resources);
  }
  return pages;
}

/** Replaces the page tree with a flat one. Requires isolated pages. */
function setPages(doc, refs) {
  const rootRef = doc.catalog.get(N('Pages'));
  const root = doc.context.lookup(rootRef, PDFDict);
  INHERITABLE.forEach(key => root.delete(N(key)));
  root.set(N('Kids'), doc.context.obj(refs));
  root.set(N('Count'), PDFNumber.of(refs.length));
  refs.forEach(ref => doc.context.lookup(ref, PDFDict).set(N('Parent'), rootRef));
}

// ── Removing content for real ──

/** Names of the XObjects a page paints, or null if that cannot be known for sure. */
function usedXObjects(doc, node, xobjects) {
  const contents = doc.context.lookup(node.get(N('Contents')));
  const streams = contents instanceof PDFArray ? contents.asArray().map(r => doc.context.lookup(r)) : [contents];
  let code = '';
  for (const s of streams) {
    if (!s) continue;
    if (!(s instanceof PDFRawStream)) { if (s instanceof PDFStream) { code += ` ${s.getContentsString()}`; continue; } return null; }
    try { code += ` ${new TextDecoder('latin1').decode(decodePDFRawStream(s).decode())}`; } catch { return null; }
  }
  const used = new Set([...code.matchAll(/\/([^\s/[\]<>(){}%]+)\s+Do\b/g)].map(m => N(m[1])));
  // Old files let forms and Type3 fonts borrow the resources of the page that uses them.
  for (const name of used) {
    const dict = dictOf(doc, xobjects.get(name));
    if (dict?.get(N('Subtype')) === N('Form') && !dict.has(N('Resources'))) return null;
  }
  const fonts = dictOf(doc, dictOf(doc, node.get(N('Resources')))?.get(N('Font')));
  for (const ref of fonts?.values() ?? []) {
    const font = dictOf(doc, ref);
    if (font?.get(N('Subtype')) === N('Type3') && !font.has(N('Resources'))) return null;
  }
  return used;
}

/**
 * Many programs list the images of the whole document on every page. Without this, an image of a
 * removed page would stay in the file through the pages that are kept. Requires isolated pages.
 */
function pruneImages(doc, nodes) {
  for (const node of nodes) {
    const xobjects = doc.context.lookup(node.get(N('Resources')), PDFDict).lookup(N('XObject'), PDFDict);
    if (!xobjects.keys().length) continue;
    const used = usedXObjects(doc, node, xobjects);
    if (used) xobjects.keys().filter(k => !used.has(k)).forEach(k => xobjects.delete(k));
  }
}

/** Removes the form fields shown on these pages, including their stored values. */
function removeFieldsOn(doc, nodes) {
  if (!doc.catalog.has(N('AcroForm'))) return;
  const onPage = new Set();
  for (const node of nodes) {
    const annots = doc.context.lookup(node.get(N('Annots')));
    if (annots instanceof PDFArray) annots.asArray().forEach(a => onPage.add(doc.context.lookup(a)));
  }
  const { acroForm } = doc.getForm(); // also drops XFA, a second copy of the form data
  const removed = new Set();
  for (const [field, ref] of acroForm.getAllFields()) {
    if (!field.getWidgets) continue;
    const widgets = field.getWidgets();
    const hit = widgets.map((w, i) => (onPage.has(w.dict) ? i : -1)).filter(i => i >= 0);
    if (!hit.length) continue;
    if (hit.length === widgets.length) { acroForm.removeField(field); removed.add(ref); }
    else hit.reverse().forEach(i => field.removeWidget(i));
  }
  const order = doc.context.lookup(acroForm.dict.get(N('CO')));
  if (order instanceof PDFArray) acroForm.dict.set(N('CO'), doc.context.obj(order.asArray().filter(r => !removed.has(r))));
}

const KEEP_ON_EMPTY_PAGE = new Set(['Type', 'Parent', 'MediaBox', 'CropBox', 'Rotate', 'UserUnit'].map(N));

/** Strips the content of some pages: text, images, notes, form fields and hidden copies of them. */
function emptyPages(doc, allNodes, nodes) {
  const gone = new Set(nodes);
  removeFieldsOn(doc, nodes);
  for (const node of nodes) {
    node.keys().filter(k => !KEEP_ON_EMPTY_PAGE.has(k)).forEach(k => node.delete(k));
    node.set(N('Contents'), doc.context.obj([]));
    node.set(N('Resources'), doc.context.obj({ Font: {}, XObject: {}, ExtGState: {} }));
    node.set(N('Annots'), doc.context.obj([]));
  }
  // The accessibility tree can hold the text of the page a second time.
  doc.catalog.delete(N('StructTreeRoot'));
  doc.catalog.delete(N('MarkInfo'));
  pruneImages(doc, allNodes.filter(n => !gone.has(n)));
}

/** pdf-lib writes every object it has read, used or not. This deletes those nothing points to. */
async function collectGarbage(doc) {
  await doc.flush();
  const { context } = doc, { Root, Info } = context.trailerInfo;
  const seen = new Set(), stack = [Root, Info];
  while (stack.length) {
    const obj = stack.pop();
    if (obj instanceof PDFRef) {
      if (!seen.has(obj)) { seen.add(obj); stack.push(context.lookup(obj)); }
    } else if (obj instanceof PDFDict) stack.push(...obj.values());
    else if (obj instanceof PDFArray) stack.push(...obj.asArray());
    else if (obj instanceof PDFStream) stack.push(obj.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}

export async function saveClean(doc) {
  if (doc.catalog.has(N('AcroForm'))) doc.getForm().updateFieldAppearances();
  await collectGarbage(doc);
  return doc.save({ updateFieldAppearances: false });
}

/** Turns pages into the picture `paint(index)` returns: what the picture does not show is gone. */
export async function replaceWithImages(doc, indices, paint) {
  const pages = isolatePages(doc), nodes = pages.map(p => p.node);
  const pictures = [];
  for (const i of indices) pictures.push(await paint(i));
  emptyPages(doc, nodes, indices.map(i => nodes[i]));
  for (const [n, i] of indices.entries()) {
    const { jpeg, view: [x0, y0, x1, y1] } = pictures[n];
    nodes[i].set(N('MediaBox'), doc.context.obj([x0, y0, x1, y1]));
    nodes[i].delete(N('CropBox'));
    pages[i].drawImage(await doc.embedJpg(jpeg), { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
}

// ── Whole-document operations ──

/** Keeps the given pages, in that order. `plan` is a list of { index, rotate }. */
export async function arrangePages(bytes, password, plan) {
  const doc = await loadDoc(bytes, password);
  const pages = isolatePages(doc);
  const kept = new Set(plan.map(p => p.index));
  const removed = pages.filter((_, i) => !kept.has(i));
  if (removed.length) emptyPages(doc, pages.map(p => p.node), removed.map(p => p.node));
  for (const { index, rotate } of plan) {
    if (rotate) pages[index].setRotation(degrees((((pages[index].getRotation().angle + rotate) % 360) + 360) % 360));
  }
  setPages(doc, plan.map(p => pages[p.index].ref));
  removed.forEach(p => doc.context.delete(p.ref));
  return saveClean(doc);
}

/** Turns form fields into plain content, as fields with the same name clash between files. */
function flattenForm(doc) {
  if (!doc.catalog.has(N('AcroForm'))) return false;
  const form = doc.getForm();
  if (!form.getFields().length) return false;
  form.flatten();
  return true;
}

/** One PDF per page. */
export async function* splitPages(bytes, password) {
  const src = await loadDoc(bytes, password);
  flattenForm(src);
  const pages = isolatePages(src);
  pruneImages(src, pages.map(p => p.node));
  for (const { node } of pages) {
    // Links to other pages would drag those pages into the new file.
    ['B', 'StructParents'].forEach(k => node.delete(N(k)));
    const annots = src.context.lookup(node.get(N('Annots')));
    for (const ref of annots instanceof PDFArray ? annots.asArray() : []) {
      const annot = dictOf(src, ref);
      if (!annot) continue;
      ['Dest', 'P', 'StructParent'].forEach(k => annot.delete(N(k)));
      if (dictOf(src, annot.get(N('A')))?.get(N('S')) === N('GoTo')) annot.delete(N('A'));
    }
  }
  for (let i = 0; i < pages.length; i++) {
    const doc = await PDFDocument.create();
    const ref = PDFObjectCopier.for(src.context, doc.context).copy(pages[i].ref);
    setPages(doc, [ref]);
    yield doc.save();
  }
}

/** Joins files. `sources` is a list of { bytes, password }; `onFile(i)` reports progress. */
export async function mergeDocs(sources, onFile) {
  const out = await PDFDocument.create();
  const refs = [];
  let flattened = false;
  for (const [i, source] of sources.entries()) {
    onFile(i);
    const { bytes, password } = await source();
    const src = await loadDoc(bytes, password);
    flattened = flattenForm(src) || flattened;
    const pages = isolatePages(src);
    await src.flush();
    // Copying by reference (and not page by page) keeps links between pages working.
    const copier = PDFObjectCopier.for(src.context, out.context);
    for (const page of pages) { page.node.delete(N('StructParents')); refs.push(copier.copy(page.ref)); }
  }
  setPages(out, refs);
  return { bytes: await saveClean(out), flattened };
}
