import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react';

import PublishMenuBubble from '../PublishMenuHint';
import { ContextMenu } from '../ContextMenu';

jest.mock('@/contexts/LanguageProvider', () => ({
  useTranslation: () => ({ t: (key: string) => (key === 'common.close' ? 'Close' : key) }),
}));

describe('PublishMenuBubble', () => {
  it('shows the tip and closes on a click anywhere on it', () => {
    const onClose = jest.fn();
    render(<PublishMenuBubble text="Choose Publish to Discover" onClose={onClose} />);
    fireEvent.click(screen.getByText('Choose Publish to Discover'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ContextMenu attention', () => {
  const options = [{ label: 'Publish to Discover', onClick: jest.fn() }];
  it('pulses the ⋮ button only while attention is on', () => {
    const { container, rerender } = render(<ContextMenu options={options} />);
    expect(container.querySelector('.ring-2')).toBeNull();
    rerender(<ContextMenu options={options} attention />);
    expect(container.querySelector('.ring-2')).not.toBeNull();
  });
});
