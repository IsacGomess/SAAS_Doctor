
import { useState } from "react";
import api, { clearCsrfToken, loadCsrfToken } from "../../../services/api";
import { Link, useNavigate } from "react-router-dom"; // Importa o hook useNavigate
import avatar from "../../../images/login-image.webp"; // Importa a imagem do avatar
import AuthSuccessNotice from "../components/AuthSuccessNotice";

function Login() {
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const navigate = useNavigate(); // Inicializa o hook useNavigate
  const submitDisabled = loading || success;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try { 
        const response = await api.post('/api/users/login', { email, password });
        
        console.log("[AUTH] Resposta do backend no Login:", response.data);

        // 💡 ALTERAÇÃO AQUI: Verificamos se o objeto 'user' ou os dados vieram (independente de ter a propriedade .success)
        if (response.data && (response.data.user || response.data.name)) {
            // O novo cookie de sessão exige seu próprio token anti-CSRF.
            clearCsrfToken();
            // Pega o nome do usuário de onde ele estiver no JSON
            const nomeUsuario = response.data.user?.name || response.data.name;
            localStorage.setItem('userName', nomeUsuario); 
            const registroProf = response.data.user?.registroProf;
            if (registroProf) localStorage.setItem('registroProf', registroProf);
            const userId = response.data.user?._id;
            if (userId) localStorage.setItem('userId', userId);
            // Pega o clinicaId de onde ele estiver no JSON
            const idClinica = response.data.user?.clinicaId || response.data.clinicaId;

            if (idClinica) {
                localStorage.setItem('clinicaId', idClinica);
                console.log("[AUTH] 'clinicaId' gravado com sucesso no LocalStorage:", idClinica);

                try {
                    const clinicResponse = await api.get('/api/clinics/me');
                    const nomeClinica = clinicResponse?.data?.clinica?.name || response.data.clinica?.name || '';

                    if (nomeClinica) {
                        localStorage.setItem('clinicName', nomeClinica);
                        console.log("[AUTH] 'clinicName' gravado com sucesso no LocalStorage:", nomeClinica);
                    } else {
                        localStorage.removeItem('clinicName');
                    }
                } catch (clinicErr) {
                    console.warn('[AUTH] Não foi possível buscar o nome da clínica no login:', clinicErr);
                    localStorage.removeItem('clinicName');
                }
            } else {
                console.warn("[AUTH] O backend não enviou 'clinicaId' para este usuário.");
                localStorage.removeItem('clinicaId');
                localStorage.removeItem('clinicName');
            }
            const role = response.data.user?.role;
            if (role) localStorage.setItem('role', role);

            // Após login bem-sucedido, carregamos o CSRF token associado ao refreshToken
            try {
              await loadCsrfToken();
            } catch {
              console.warn('[CSRF] não foi possível carregar o token após login');
            }

            setSuccess(true);
        } else {
            alert("Erro na estrutura de resposta do servidor.");
        }

    } catch (error) {
        console.error("[AUTH] Erro ao tentar logar:", error);
        alert("Erro de usuário ou senha ao logar.");
    } finally {
        setLoading(false);
    }
};
    return (
          <div className="login-page-wrapper">
            {success && (
              <AuthSuccessNotice message="Sucesso, Bem vindo !!" destination="/dashboard" />
            )}
            <div
                style={{
                width: '100%',
                display: 'flex',
                flexWrap: 'wrap',
                minHeight: '100vh'
              }}>
              
              {/* LADO ESQUERDO: INFOS (Painel Verde) */}
              <div  
                    style={{background: 'linear-gradient(135deg, #1E6B65 0%, #154D49 100%)',
                    flex:'1 1 450px', 
                    minWidth:'320px',
                    padding:'40px 20px',
                    padding:'60px',
                    display: "flex",
                    flexDirection: 'column',
                    justifyContent:'space-between',
                    minHeight: '100vh'}}>
                <div className="left-panel-content">
                  
                  {/* Logo */}
                  <div className="logo-area">
                    <span className="fs-3 me-2"></span>
                    <span className="fw-bold tracking-wide h4 m-0" style={{color:"white"}}></span>
                  </div>
                  
                  <h1 className="fw-bold h2 mb-4"style={{color:"white"}}>
                    Bem-vindo ao MeD.<br/>Seu sistema de gestão  de pacientes inteligente.
                  </h1>
                  
                  {/* Lista de Benefícios */}
                  <div className="benefits mt-5">
                    <div className="benefit-item">
                      <div className="benefit-icon " style={{fontSize:'40px',color:"white"}}><i className="bi bi-globe-americas-fill pe-3"></i><strong style={{color:"white",fontSize:'20px'}}>Gestão Otimizada</strong></div>
                      <div>
                        
                        <p className="small opacity-75 mb-0" style={{color:"white"}}>Entenda quanto você  faturou e acompanhe seus números sem depender de planilhas com design para celular, tablet e computador.</p>
                      </div>
                    </div>
                    
                    <div className="benefit-item">
                      <div className="benefit-icon" style={{fontSize: '40px', color:"white"}}><i className="bi bi-calendar-day pe-3"></i><strong style={{color:"white",fontSize:'20px'}}>Agenda Digital</strong></div>
                      <div>
                      
                        <p className="small opacity-75 mb-0" style={{color:"white"}}>Ganhe tempo e visualize seus atendimentos e organize sua rotina em poucos segundos.</p>
                      </div>
                    </div>

                    <div className="benefit-item">
                      <div className="benefit-icon" style={{fontSize:'40px', color:"white"}}><i className="bi bi-calendar2-plus ms-0 pe-4 "></i><strong style={{color:"white",fontSize:'20px'}}>Prontuários, Evoluções e Recomendações</strong></div>
                      <div>
                        <p className="small opacity-75 mb-0" style={{color:"white"}}>Tenha todo o histórico do paciente organizado em um só lugar, envie de forma digital recomendações aos seus pacientes gerando valor de Atendimento.</p>
                      </div>
                    </div>

                    <div className="benefit-item mt-4">
                      <div className="benefit-icon" style={{fontSize:'40px', color:"white"}}><i className="bi bi-shield-check pe-3"></i><strong style={{color:"white",fontSize:'20px'}}>Seguro e Eficiente</strong></div>
                      <div>
                        <p className="small opacity-75 mb-0" style={{color:"white"}}>
                          Menos sistemas. Menos planilhas. Menos complicação.
Tenha as principais ferramentas da sua clínica reunidas em um sistema simples, acessível e pensado para a rotina de quem atende.
Comece a organizar sua clínica ou seus atendimentos particulares com o Med1.
                        </p>
                      </div>
                    </div>
                  </div>

                </div>
              </div>

                            {/* LADO DIREITO: CONTAINER DO PAINEL INTEIRO */}
              <div className="right-panel" style={{
                flex: '1 1 450px',
                minWidth: '320px',
                padding: '40px 20px',
                backgroundColor: '#F8F9FA',
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '40px',
                boxSizing: 'border-box'
              }}>
                
                {/* CARD BRANCO CENTRALIZADO (Isolado de interferências externas) */}
                <div className="login-form-card" style={{
                  backgroundColor: '#FFFFFF',
                  width: '100%',
                  maxWidth: '420px',
                  padding: '45px 35px',
                  borderRadius: '16px',
                  boxShadow: '0 10px 30px rgba(0, 0, 0, 0.04)',
                  boxSizing: 'border-box',
                  display: 'block' /* Força o comportamento de bloco clássico para não empilhar errado */
                }}>
                  
                  {/* Bloco do Avatar Médico */}
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '15px' }}>
                    <div style={{
                      width: '70px',
                      height: '70px',
                      borderRadius: '50%',
                      backgroundColor: '#F0F2F5',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '28px'
                    }}>
                      <img src={avatar} alt="AvatarMédico" style={{width:'60px',height:'60px',borderRadius:'50%'}}/>️
                    </div>
                  </div>

                  {/* Título Principal */}
                  <div style={{ textAlign: 'center', marginBottom: '35px' }}>
                    <h2 style={{ 
                      fontWeight: '700', 
                      color: '#212529', 
                      fontSize: '28px', 
                      margin: '0',
                      letterSpacing: '-0.5px'
                    }}>
                      Acesse sua conta
                    </h2>
                  </div>

                  <form onSubmit={handleSubmit} style={{ display: 'block', margin: '0', padding: '0' }}>
                    
                    {/* Campo E-mail */}
                    <div style={{ marginBottom: '20px', display: 'block', textAlign: 'left' }}>
                      <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#495057', marginBottom: '8px' }}>
                        E-mail Profissional
                      </label>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <span style={{ position: 'absolute', left: '16px', fontSize: '18px', zIndex: '5', pointerEvents: 'none' ,opacity: '0.3' }}>
                          📧
                        </span>
                        <input 
                          type="email" 
                          placeholder="seu@email.com" 
                          value={email} 
                          onChange={(e) => setEmail(e.target.value)} 
                          required
                          style={{ 
                            paddingLeft: '48px', 
                            height: '50px', 
                            borderRadius: '10px', 
                            border: '1px solid #DEE2E6', 
                            width: '100%',
                            fontSize: '15px',
                            backgroundColor: '#FFFFFF',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                    </div>

                    {/* Campo Senha */}
                    <div style={{ marginBottom: '25px', display: 'block', textAlign: 'left' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label style={{ fontSize: '14px', fontWeight: '600', color: '#495057', margin: '0' }}>
                          Senha
                        </label>
                        <span 
                          onClick={() => navigate("/forgot-password")}
                          style={{ color: '#1E6B65', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}
                        >
                          Esqueceu a senha?
                        </span>
                      </div>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <span style={{ position: 'absolute', left: '16px', fontSize: '18px', zIndex: '5', pointerEvents: 'none' , opacity: '0.3' }}>
                          🔒
                        </span>
                        <input 
                          type="password" 
                          placeholder="Sua senha secreta" 
                          value={password} 
                          onChange={(e) => setPassword(e.target.value)} 
                          required
                          style={{ 
                            paddingLeft: '48px', 
                            height: '50px', 
                            borderRadius: '10px', 
                            border: '1px solid #DEE2E6', 
                            width: '100%',
                            fontSize: '15px',
                            backgroundColor: '#FFFFFF',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                    </div>

                    {/* Botão Entrar Ocupando 100% */}
                    <div style={{ display: 'block', marginBottom: '25px' }}>
                      <button 
                      type="submit"
                      disabled={submitDisabled}
                      style={{
                        backgroundColor: '#1E6B65',
                        color: '#FFFFFF',
                        width: '100%',
                        height: '50px',
                        borderRadius: '10px',
                        border: 'none',
                        fontWeight: '700',
                        fontSize: '15px',
                        letterSpacing: '0.5px',
                        cursor: submitDisabled ? 'not-allowed' : 'pointer',
                        opacity: submitDisabled ? 0.7 : 1
                      }}
                      >
                      {loading ? 'ENTRANDO...' : 'ENTRAR '}
                      </button>
                    </div>

                    {/* Seção Criar Conta */}
                    <div style={{ textAlign: 'center', paddingTop: '15px', borderTop: '1px solid #E9ECEF', marginBottom: '20px' }}>
                      <span style={{ color: '#6C757D', fontSize: '14px' }}>Não possui conta? </span>
                      <span 
                        onClick={() => navigate("/register")} 
                        style={{ color: '#1E6B65', fontWeight: '700', fontSize: '14px', cursor: 'pointer' }}
                      >
                        Crie uma agora
                      </span>
                    </div>
                  </form>

                  {/* Rodapé de Termos */}
                  <div style={{ textAlign: 'center', fontSize: '12px', color: '#6C757D', marginTop: '10px' }}>
                    <Link to="/termos-de-uso" style={{ cursor: 'pointer', color: '#6C757D', textDecoration: 'none' }}>Termos de Uso</Link>
                    <span style={{ margin: '0 8px' }}>|</span>
                    <Link to="/politica-de-privacidade" style={{ cursor: 'pointer', color: '#6C757D', textDecoration: 'none' }}>Política de Privacidade</Link>
                  </div>

                </div>
              </div>

            </div>
          </div>
    );
} 

export default Login;