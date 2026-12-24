import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronDown, LoaderCircle, X } from 'lucide-react';
import { useOverlayFocus } from '../lib/overlay-focus';
import { useUi } from '../store/ui';

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

export function Button({
  variant = 'secondary',
  loading = false,
  icon,
  size = 'md',
  className,
  children,
  disabled,
  ...rest
}: ButtonProps): ReactNode {
  const cls =
    variant === 'primary'
      ? 'b b-primary'
      : variant === 'ghost'
        ? 'b b-ghost'
        : variant === 'destructive'
          ? 'b b-danger'
          : 'b b-glass';
  return (
    <button
      type="button"
      className={cx(cls, size === 'sm' && 'b-sm', size === 'lg' && 'b-lg', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="ic spin" aria-hidden /> : icon}
      {children !== undefined && children !== null ? <span>{children}</span> : null}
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
      className={cx('icon-btn', size === 'sm' && 'sm', className)}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export function Select({ className, children, ...rest }: SelectProps): ReactNode {
  return (
    <span className="select-wrap">
      <select className={cx('select', className)} {...rest}>
        {children}
      </select>
      <ChevronDown className="ic select-chevron" aria-hidden />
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
    <div className="empty empty-state" role="status">
      <span className="e-ico empty-icon" aria-hidden>
        {icon}
      </span>
      <h3 className="t-title-md">{title}</h3>
      {action}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }): ReactNode {
  return (
    <div className="error-banner" role="alert">
      <AlertTriangle className="ic" aria-hidden />
      <span>{message}</span>
      {onRetry ? (
        <Button variant="ghost" size="sm" onClick={onRetry}>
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
          <div className="skeleton-card" key={index}>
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
  useOverlayFocus({
    active: true,
    containerRef: ref,
    onEscape: () => onClose(),
  });

  return createPortal(
    <div
      className="modal-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={cx('modal', wide && 'modal-wide')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
      >
        <header className="modal-head">
          <h2 className="t-title-lg" id={titleId}>
            {title}
          </h2>
          <IconButton label="Close" size="sm" onClick={onClose}>
            <X className="ic" aria-hidden />
          </IconButton>
        </header>
        <div className="modal-body" tabIndex={0}>{children}</div>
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
  eyebrow,
}: {
  title: string;
  facts?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}): ReactNode {
  return (
    <header className="page-head">
      <div className="page-title ph-txt">
        {eyebrow ? <span className="eyebrow-sm">{eyebrow}</span> : null}
        <h1 className="t-title-lg" tabIndex={-1}>{title}</h1>
        {facts ? <div className="sub facts">{facts}</div> : null}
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
  const cls =
    tone === 'berry'
      ? 'pill pill-accent'
      : tone === 'teal' || tone === 'success'
        ? 'pill pill-aqua'
        : tone === 'warning'
          ? 'pill pill-gold'
          : tone === 'danger'
            ? 'pill b-danger-soft'
            : tone === 'info'
              ? 'pill pill-aqua'
              : 'pill';
  return <span className={cx('badge', cls)}>{children}</span>;
}

interface FieldChildProps {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling';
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
  const generatedId = useId();
  const errorId = `${generatedId}-error`;
  const child = isValidElement<FieldChildProps>(children)
    ? (children as ReactElement<FieldChildProps>)
    : null;
  const controlId = child?.props.id ?? `${generatedId}-control`;
  const describedBy = error
    ? [child?.props['aria-describedby'], errorId].filter(Boolean).join(' ')
    : child?.props['aria-describedby'];
  const control =
    child && error
      ? cloneElement(child, {
          id: controlId,
          'aria-invalid': true,
          ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        })
      : child
        ? cloneElement(child, { id: controlId })
        : children;

  return (
    <div className="field">
      <label className="field-label" htmlFor={child ? controlId : undefined}>
        {label}
      </label>
      {control}
      {error ? (
        <span id={errorId} className="field-error" role="alert">
          <AlertTriangle className="ic-xs" aria-hidden />
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Spinner(): ReactNode {
  return <LoaderCircle className="ic spin" aria-hidden />;
}

export function ToastHost(): ReactNode {
  const toast = useUi((state) => state.toast);
  const dismiss = useUi((state) => state.dismissToast);

  useEffect(() => {
    if (!toast) return;
    if (toast.persistent) return;
    const timer = setTimeout(dismiss, toast.durationMs ?? (toast.action ? 8_000 : 6_000));
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  if (!toast) return null;
  return (
    <div className="toast app-toast" role="status" aria-live="polite" key={toast.id}>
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
        <X className="ic-sm" aria-hidden />
      </IconButton>
    </div>
  );
}
