// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Field } from './ui';

afterEach(() => cleanup());

describe('Field', () => {
  it('keeps the error out of the label and associates it through aria-describedby/aria-invalid', () => {
    render(
      <Field label="Password" error="Email or password is wrong.">
        <input type="text" />
      </Field>,
    );

    const input = screen.getByRole('textbox', { name: 'Password' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const error = document.getElementById(describedBy!);
    expect(error?.textContent).toContain('Email or password is wrong.');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(screen.getByLabelText('Password')).toBe(input);
  });

  it('leaves a valid field without invalid/describedby attributes', () => {
    render(
      <Field label="Email">
        <input type="email" />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
  });
});
