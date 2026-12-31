import React, { useState, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Bell, Settings, LogOut, Shield, Menu, X } from 'lucide-react';
import { db, auth } from '../firebaseConfig';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';

const CounselorSidebar = ({ responsive = false }) => {
    const navigate = useNavigate();
    const [unreadCount, setUnreadCount] = useState(0);
    const [mobileOpen, setMobileOpen] = useState(false);

    // ── Real-time unread notification count from Firestore (only after counselor auth is verified) ──
    useEffect(() => {
        let unsubNotifs = null;
        let active = true;

        const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
            if (unsubNotifs) {
                unsubNotifs();
                unsubNotifs = null;
            }
            if (!fbUser) {
                setUnreadCount(0);
                return;
            }
            try {
                const snap = await getDoc(doc(db, 'users', fbUser.uid));
                if (!active || !snap.exists() || snap.data().role !== 'counselor') {
                    setUnreadCount(0);
                    return;
                }
            } catch {
                return;
            }

            const q = query(
                collection(db, 'counselorNotifications'),
                where('read', '==', false)
            );
            unsubNotifs = onSnapshot(
                q,
                (snapshot) => {
                    setUnreadCount(snapshot.size);
                },
                () => {
                    setUnreadCount(0);
                }
            );
        });

        return () => {
            active = false;
            unsubAuth();
            if (unsubNotifs) unsubNotifs();
        };
    }, []);

    const handleLogout = async () => {
        try {
            await signOut(auth);
        } catch {
            // ignore signOut errors and clear local session
        }
        localStorage.removeItem('counselor_currentUser');
        navigate('/counselor-login');
    };

    const navItemClass = ({ isActive }) =>
        `flex items-center space-x-3 w-full p-3 rounded-xl transition-all duration-200 ${isActive
            ? 'bg-secondary text-primary shadow-md'
            : 'text-white/80 hover:bg-white/10 hover:text-white'
        }`;

    const sidebarClasses = responsive
        ? `w-64 h-screen bg-primary border-r border-primary/20 flex flex-col p-6 fixed left-0 top-0 shadow-[4px_0_24px_rgba(0,0,0,0.08)] z-50 transform transition-transform duration-200 ease-out ${mobileOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`
        : 'w-64 h-screen bg-primary border-r border-primary/20 flex flex-col p-6 fixed left-0 top-0 shadow-[4px_0_24px_rgba(0,0,0,0.02)] z-50';

    return (
        <>
            {responsive && (
                <div className="lg:hidden fixed top-0 left-0 right-0 h-16 bg-primary text-white flex items-center justify-between px-4 z-40 shadow-sm">
                    <span className="font-bold text-base tracking-tight">Counselor Portal</span>
                    <button
                        type="button"
                        onClick={() => setMobileOpen(prev => !prev)}
                        className="p-2 rounded-lg hover:bg-white/10 transition-colors"
                        aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
                    >
                        {mobileOpen ? <X size={22} /> : <Menu size={22} />}
                    </button>
                </div>
            )}
            {responsive && mobileOpen && (
                <div
                    className="lg:hidden fixed inset-0 bg-black/40 z-40"
                    onClick={() => setMobileOpen(false)}
                />
            )}
            <div className={sidebarClasses}>
                <div className="flex items-center space-x-3 mb-10 pl-2">
                    <span className="text-xl font-bold text-white">Counselor Portal</span>
                </div>

                <nav className="flex-1 space-y-2" onClick={() => responsive && setMobileOpen(false)}>
                <NavLink to="/counselor-dashboard" className={navItemClass}>
                    <LayoutDashboard size={20} />
                    <span className="font-medium">Dashboard</span>
                </NavLink>

                <NavLink to="/counselor-notifications" className={navItemClass}>
                    <div className="relative">
                        <Bell size={20} />
                        {unreadCount > 0 && (
                            <span className="absolute -top-1 -right-1 flex h-3 w-3">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                            </span>
                        )}
                    </div>
                    <span className="font-medium">Notifications</span>
                    {unreadCount > 0 && (
                        <span className="ml-auto bg-red-400 text-white py-0.5 px-2 rounded-full text-xs font-bold shadow-sm">
                            {unreadCount}
                        </span>
                    )}
                </NavLink>

                <NavLink to="/counselor-tutor-requests" className={navItemClass}>
                    <Shield size={20} />
                    <span className="font-medium">Tutor Requests</span>
                </NavLink>

                <NavLink to="/counselor-settings" className={navItemClass}>
                    <Settings size={20} />
                    <span className="font-medium">Settings</span>
                </NavLink>
            </nav>

                <div className="mt-auto">
                    <button
                        onClick={handleLogout}
                        className="flex items-center space-x-3 w-full p-3 text-red-300 hover:bg-red-500/10 hover:text-red-200 rounded-xl transition-all duration-200"
                    >
                        <LogOut size={20} />
                        <span className="font-medium">Logout</span>
                    </button>
                </div>
            </div>
        </>
    );
};

export default CounselorSidebar;
