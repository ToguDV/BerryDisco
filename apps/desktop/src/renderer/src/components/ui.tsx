import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronDown, LoaderCircle, X } from 'lucide-react';
import { useUi } from '../store/ui';

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = 'secondary',
  loading = false,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps): ReactNode {
  return (
    <button
      type="button"
      className={cx('btn', `btn-${variant}`, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="icon spin" aria-hidden /> : icon}
      <span>{children}</span>
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: 'sm' | 'md';
}

export function IconButton({ label, size = 'md', className, children, ...rest }: IconButtonProps): ReactNode {
  return (
    <button
      type="button"
      className={cx('icon-btn', size === 'sm' && 'icon-btn-sm', className)}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

/** A native select with a token-coloured chevron; the platform arrow is hidden in CSS. */
export function Select({ className, children, ...rest }: SelectProps): ReactNode {
  return (
    <span className="select-wrap">
      <select className={cx('select', className)} {...rest}>
        {children}
      </select>
      <ChevronDown className="icon-sm select-chevron" aria-hidden />
    </span>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, action }: EmptyStateProps): ReactNode {
  return (
    <div className="empty-state" role="status">
      <span className="empty-icon" aria-hidden>
        {icon}
      </span>
      <p className="t-title-md">{title}</p>
      {action}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }): ReactNode {
  return (
    <div className="error-banner" role="alert">
      <AlertTriangle className="icon" aria-hidden />
      <span>{message}</span>
      {onRetry ? (
        <Button variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function SkeletonRows({ count = 10, variant = 'row' }: { count?: number; variant?: 'row' | 'card' }): ReactNode {
  if (variant === 'card') {
    return (
      <div className="album-grid" aria-hidden>
        {Array.from({ length: count }, (_, index) => (
          <div className="album-card skeleton-card" key={index}>
            <div className="skeleton skeleton-art" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line short" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="skeleton-rows" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div className="skeleton-row" key={index}>
          <div className="skeleton skeleton-thumb" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Modal({ title, onClose, children, footer, wide = false }: ModalProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const previous = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    previous.current = document.activeElement;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab' || !ref.current) return;
      const focusable = ref.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const focusTarget = ref.current?.querySelector<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    );
    focusTarget?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous.current instanceof HTMLElement) previous.current.focus();
    };
  }, []);

  return createPortal(
    <div className="modal-scrim" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div
        className={cx('modal', wide && 'modal-wide')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
      >
        <header className="modal-head">
          <h2 className="t-title-lg" id={titleId}>
            {title}
          </h2>
          <IconButton label="Close" size="sm" onClick={onClose}>
            <X className="icon" aria-hidden />
          </IconButton>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmDialogProps {
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  destructive = false,
  onConfirm,
  onClose,
  busy = false,
}: ConfirmDialogProps): ReactNode {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            onClick={onConfirm}
            loading={busy}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {body ? <p className="confirm-body t-body-md">{body}</p> : null}
    </Modal>
  );
}

export function PageHeader({
  title,
  facts,
  actions,
}: {
  title: string;
  facts?: ReactNode;
  actions?: ReactNode;
}): ReactNode {
  return (
    <header className="page-head">
      <div className="page-title">
        <h1 className="t-title-lg">{title}</h1>
        {facts ? <div className="facts">{facts}</div> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'berry' | 'teal';
}): ReactNode {
  return <span className={cx('badge', `badge-${tone}`)}>{children}</span>;
}

export function Field({
  label,
  children,
  error,
}: {
  label: string;
  children: ReactNode;
  error?: string | null;
}): ReactNode {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? (
        <span className="field-error" role="alert">
          <AlertTriangle className="icon-sm" aria-hidden />
          {error}
        </span>
      ) : null}
    </label>
  );
}

export function Spinner(): ReactNode {
  return <LoaderCircle className="icon spin" aria-hidden />;
}

export function ToastHost(): ReactNode {
  const toast = useUi((state) => state.toast);
  const dismiss = useUi((state) => state.dismissToast);

  useEffect(() => {
    if (!toast) return;
    if (toast.persistent) return;
    const timer = setTimeout(dismiss, toast.action ? 8_000 : 6_000);
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite" key={toast.id}>
      <span>{toast.message}</span>
      {toast.action && toast.actionLabel ? (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            toast.action?.();
            dismiss();
          }}
        >
          {toast.actionLabel}
        </button>
      ) : null}
      <IconButton label="Dismiss" size="sm" onClick={dismiss}>
        <X className="icon-sm" aria-hidden />
      </IconButton>
    </div>
  );
}
