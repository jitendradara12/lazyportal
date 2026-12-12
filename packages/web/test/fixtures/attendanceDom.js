globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Minimal DOM shim sufficient for mounting React components with effects in Node.
class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
    this.ownerDocument = null;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, beforeChild) {
    if (!beforeChild) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(beforeChild);
    if (idx === -1) return this.appendChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    this.childNodes = v ? [new FakeText(String(v))] : [];
  }
}

class FakeText extends FakeNode {
  constructor(text) {
    super(3);
    this.nodeValue = String(text);
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v);
  }
}

class FakeComment extends FakeNode {
  constructor(text) {
    super(8);
    this.nodeValue = String(text);
  }
  get textContent() {
    return "";
  }
}

class FakeElement extends FakeNode {
  constructor(tagName) {
    super(1);
    this.tagName = String(tagName).toUpperCase();
    this.attributes = new Map();
    this.style = {};
    this._listeners = new Map();
    this.disabled = false;
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(event) {
    let stopped = false;
    event.target ??= this;
    event.stopPropagation = () => { stopped = true; };
    event.preventDefault ??= () => {};
    let node = this;
    while (node && !stopped) {
      event.currentTarget = node;
      for (const fn of [...(node._listeners?.get(event.type) ?? [])]) {
        fn.call(node, event);
      }
      node = node.parentNode;
    }
    return true;
  }
  findAll(predicate, acc = []) {
    if (predicate(this)) acc.push(this);
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) child.findAll(predicate, acc);
    }
    return acc;
  }
  click() {
    this.dispatchEvent({ type: "click", bubbles: true });
  }
}

export const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
  get length() {
    return storage.size;
  },
  key: (i) => [...storage.keys()][i] ?? null,
};

const windowTarget = new EventTarget();
const docTarget = new EventTarget();
export const browser = { visibility: "visible", online: true };

const docAttributes = new Map();
globalThis.document = {
  nodeType: 9,
  activeElement: null,
  visibilityState: "visible",
  documentElement: Object.assign(new FakeElement("html"), {
    setAttribute: (k, v) => docAttributes.set(k, String(v)),
    getAttribute: (k) => docAttributes.get(k) ?? null,
  }),
  createElement(tag) {
    const el = new FakeElement(tag);
    el.ownerDocument = globalThis.document;
    return el;
  },
  createElementNS(_ns, tag) {
    const el = new FakeElement(tag);
    el.ownerDocument = globalThis.document;
    return el;
  },
  createTextNode(text) {
    const t = new FakeText(text);
    t.ownerDocument = globalThis.document;
    return t;
  },
  createComment(text) {
    const c = new FakeComment(text);
    c.ownerDocument = globalThis.document;
    return c;
  },
  querySelector: () => null,
  addEventListener: docTarget.addEventListener.bind(docTarget),
  removeEventListener: docTarget.removeEventListener.bind(docTarget),
  dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
};
Object.defineProperty(globalThis.document, "visibilityState", {
  get: () => browser.visibility,
  configurable: true,
});

Object.defineProperty(globalThis.navigator, "onLine", {
  get: () => browser.online,
  configurable: true,
});

globalThis.window = {
  navigator: globalThis.navigator,
  document: globalThis.document,
  localStorage: globalThis.localStorage,
  location: { origin: "http://localhost:5173" },
  history: { state: null, pushState() {}, back() {}, scrollRestoration: "auto" },
  HTMLIFrameElement: function HTMLIFrameElement() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  addEventListener: windowTarget.addEventListener.bind(windowTarget),
  removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
  dispatchEvent: windowTarget.dispatchEvent.bind(windowTarget),
};

if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, init) {
      super(type, init);
      this.detail = init?.detail;
    }
  };
}
