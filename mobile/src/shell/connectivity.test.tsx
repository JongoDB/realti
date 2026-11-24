import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as Network from 'expo-network';
import { ConnectionBoundary } from './connectivity';
import { useEffect } from 'react';
import { ConfirmPasskeySheet } from '../auth/confirm-passkey';

jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn(), addNetworkStateListener: jest.fn() }));
describe('docs/specs/native-apps.md', () => {
  it('dismisses the native confirmation modal while offline so the offline view is visible', async () => {
    let update!: (state: Network.NetworkState) => void;
    jest.mocked(Network.getNetworkStateAsync).mockResolvedValueOnce({ isConnected: true });
    jest.mocked(Network.addNetworkStateListener).mockImplementation(listener => { update = listener; return { remove: jest.fn() }; });
    await render(<ConnectionBoundary retry={jest.fn()}><ConfirmPasskeySheet email="buyer@example.test" send={jest.fn()} verify={jest.fn()} close={jest.fn()} /></ConnectionBoundary>);
    expect(screen.getByText("Confirm it's you")).toBeTruthy();
    await act(async () => update({ isConnected: false }));
    expect(screen.queryByTestId('confirm-passkey-sheet', { includeHiddenElements: true })?.props.visible ?? false).toBe(false);
    expect(screen.queryByText("Confirm it's you")).toBeNull();
    expect(screen.getByRole('header', { name: "You're offline" })).toBeTruthy();
  });
  it('ignores a manual check that resolves after a newer network event', async () => {
    let update!: (state: Network.NetworkState) => void;
    let finish!: (state: Network.NetworkState) => void;
    jest.mocked(Network.getNetworkStateAsync).mockResolvedValueOnce({ isConnected: false }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    jest.mocked(Network.addNetworkStateListener).mockImplementation(listener => { update = listener; return { remove: jest.fn() }; });
    const retry = jest.fn();
    await render(<ConnectionBoundary retry={retry}><Text>Connected page</Text></ConnectionBoundary>);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => update({ isConnected: true }));
    await act(async () => finish({ isConnected: false }));
    expect(screen.getByText('Connected page')).toBeTruthy();
    expect(screen.queryByText("You're offline")).toBeNull();
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it('hides all pages offline, checks Try again, and automatically retries once on reconnect', async () => {
    const remove = jest.fn(); const retry = jest.fn();
    const unmounted = jest.fn();
    function Page() { useEffect(() => unmounted, []); return <Text>Web content</Text>; }
    let update!: (state: Network.NetworkState) => void;
    jest.mocked(Network.getNetworkStateAsync).mockResolvedValue({ isConnected: false });
    jest.mocked(Network.addNetworkStateListener).mockImplementation(listener => { update = listener; return { remove }; });
    const view = await render(<ConnectionBoundary retry={retry}><Page /></ConnectionBoundary>);
    expect(await screen.findByRole('header', { name: "You're offline" })).toBeTruthy();
    expect(screen.getByText("Realti needs a connection. It will try again when you're back online.")).toBeTruthy();
    expect(screen.queryByText('Web content')).toBeNull();
    expect(unmounted).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).not.toHaveBeenCalled();
    await act(async () => update({ isConnected: true, isInternetReachable: true }));
    expect(screen.getByText('Web content')).toBeTruthy();
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => update({ isConnected: true }));
    expect(retry).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
