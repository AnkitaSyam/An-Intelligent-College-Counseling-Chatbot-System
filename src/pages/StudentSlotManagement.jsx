import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import Sidebar from '../components/Sidebar';
import SlotBooking from '../components/SlotBooking';

const StudentSlotManagement = () => {
    const navigate = useNavigate();

    useEffect(() => {
        const user = localStorage.getItem('counseling_currentUser');
        if (!user) {
            navigate('/');
        }
    }, [navigate]);

    return (
        <div className="flex min-h-screen bg-[#F7F5EE]">
            <Sidebar responsive />

            <main className="flex-1 lg:ml-64 pt-20 lg:pt-8 px-4 sm:px-6 lg:px-10 pb-14">
                <div className="max-w-6xl mx-auto">
                    <header className="mb-8 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#6B7048] mb-2">
                                Student Wellness Portal
                            </p>
                            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-[#2E3016] tracking-tight">
                                Book a Counseling Session
                            </h1>
                            <p className="text-[#666858] mt-2 text-sm sm:text-base max-w-2xl">
                                Schedule a one-on-one session with your college counselor.
                            </p>
                        </div>

                        <button
                            type="button"
                            onClick={() => navigate('/chat-counselor')}
                            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white text-[#41431B] border border-[#D8D3C2] hover:bg-[#41431B] hover:text-white hover:border-[#41431B] font-semibold text-sm shadow-sm transition-all duration-200 whitespace-nowrap self-start sm:self-auto"
                        >
                            <MessageCircle size={18} />
                            <span>Chat with Counselor</span>
                        </button>
                    </header>

                    <SlotBooking />
                </div>
            </main>
        </div>
    );
};

export default StudentSlotManagement;
