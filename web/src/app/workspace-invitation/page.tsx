import { Invitation } from '@/components/workspaces/invitation';
import { AuthStory } from '@/components/auth/auth-story';
export const metadata = { title: 'Convite para workspace' };
const Page = () => <main id="main-content" className="auth-page"><AuthStory /><section className="auth-form-panel"><Invitation /></section></main>;
export default Page;
