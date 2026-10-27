interface DropPayload {
  type: "drop";
  paths: string[];
  position: { x: number; y: number };
}

interface DropEvent {
  payload: DropPayload;
}

type DropHandler = (event: DropEvent) => void;

declare global {
  interface Window {
    __dispatchNativeDrop?: (
      paths: string[],
      position: { x: number; y: number },
    ) => void;
  }
}

export function getCurrentWebview() {
  return {
    onDragDropEvent: async (handler: DropHandler) => {
      const dispatch = (paths: string[], position: { x: number; y: number }) => {
        handler({ payload: { type: "drop", paths, position } });
      };
      window.__dispatchNativeDrop = dispatch;

      return () => {
        if (window.__dispatchNativeDrop === dispatch) {
          delete window.__dispatchNativeDrop;
        }
      };
    },
  };
}
